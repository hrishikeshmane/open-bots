#!/usr/bin/env node
// Computer use phases 1 and 2 end to end through REAL T3 with a STUB model (docs/hld/computer-use.md): no
// model call, no credentials. A private throwaway stack (this checkout's launcher, a scratch state
// dir under ~/opne-bots-dev/scratch, T3 on --t3-port, its control API on --control-port, the BUILT
// bot-web on --web-port; never 3773/3774 or the shared 4773/4779/5174) runs a claude-bots Bot on the
// native Claude binary, its model a local Anthropic Messages stub this script serves. The stub reads
// the last tool results from each request to build its next call (the token and summary of a
// needs_approval answer go back verbatim in preview_confirm).
//
// The Bot's own browser opens the fixture sites `news.test`, `shop.test` and `pop.test`, served by
// one loopback server on --fixture-port. They are reachable only through the computer proxy's explicit
// test allow (a dev launcher with OPEN_BOTS_COMPUTER_TEST_ALLOW set, for this private launcher only;
// computer/proxy.mjs). In order:
//   on:       Computer on through PUT /v1/bots/:bot/computer; the settings pin and allow the server;
//   first:    Take over before the Bot opened anything (the browser starts on about:blank), type
//             news.test into the address field (a local address is refused there), Give back → the
//             Bot's snapshot sees that page;
//   open:     preview_navigate http://news.test/ → needs_approval → preview_confirm {token, summary} →
//             the card "Allow this in the browser?" with the summary, the token nowhere in the page,
//             Allow once / Allow for this site / Deny → Allow for this site in bot-web (a browser-site
//             rule) → the navigation replays → preview_snapshot {includeImage} → the chat's step rows
//             ("Went to news.test") and the thumbnail (shots/<nativeId>.jpg);
//   ruled:    a new chat (a new session, no grant) opens news.test with no card; "Sites this Bot may use";
//   page:     Details › Computer: the live page (a painted frame), the site, the steps;
//   popup:    the Bot clicks a target=_blank link to pop.test → needs_approval → Allow once → a second
//             tab; the tab strip shows two tabs, the Bot's marked;
//   held:     Take over → controller "you", "You're using the computer"; the Bot's preview_click
//             answers owner_has_control; the owner closes the other tab; Give back → the next click works;
//   download: the Bot opens a file twice → two downloads in the quarantine (0600); Save copies one
//             into the Bot folder's downloads/ ("Saved to downloads/report.txt"); Delete removes the other;
//   deny:     a navigate the owner denies reads "Asked to open deny.test" in the chat;
//   shop:     a second site asks again (Allow for this site); it sets a cookie → "Signed in to shop.test";
//             Remove one site; Sign out of every site with "Also forget the sites" empties both;
//   off:      the UI switch turns it off → the running session's tool answers "The computer is off for
//             this Bot." (Claude 2.1.303), or Claude drops the tools (2.1.282, 2.1.312) and it answers
//             "No such tool available"; either way the chat reads "Tried to use its computer, which is off"; a new
//             chat lists no computer tools; the settings pin and ask nothing.
// "Offered" tools are the request's inline `tools` plus the names Claude lists as deferred behind
// ToolSearch (2.1.312: in a system reminder), less those it says are no longer available.
// With --shots DIR: the Computer page Take over first / on / held / off / phone (390), dark and
// light, the cards (site-card: Allow for this site), the downloads, the tabs, the chat with its thumbnail.
//
//   node scripts/ws.mjs build @open-bots/bot-web                    # the production build (B1)
//   node scripts/qa/computer-e2e.ts [--t3-port 4551 --control-port 4552 --web-port 5551 --fixture-port 4553]
//        [--out DIR] [--shots DIR] [--claude <native binary>] [--keep]
//
// About 4 minutes. Stops the private launcher (its browsers with it), the stub, the fixture server
// and Chrome; deletes the state unless --keep.
import { execFileSync, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { COMPUTER_OFF_STEP, computerStepText } from "../../packages/bot-kit/src/chat/computer.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { botsProviderInstanceConfig } from "../../packages/t3-adapter/src/botsInstance.ts";
// @ts-ignore: plain JS
import { maskGateTokens } from "../../apps/openbots/src/computer/gates.mjs";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import type { ThreadChatView } from "../../packages/t3-adapter/src/types.ts";
// @ts-ignore: plain JS helpers
import { findNativeClaude, nativeClaudeBin } from "../lib/nativeClaude.mjs";
// @ts-ignore: plain JS helpers
import { launchChrome } from "./cdp.mjs";
import { removeState } from "./removeState.mjs";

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
  if (["3773", "3774", "4773", "4779", "5174", "4883", "4889", "5284", "4983", "4989", "5384", "5083", "5089", "5484", "4412"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's T3; 4773/4779/5174 the shared server; the rest other stacks')`);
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
  // The Bot-side gate tokens a tool's answer quotes are masked: this log and its JSON may be uploaded.
  const text = maskGateTokens(detail === undefined ? "" : typeof detail === "string" ? detail : (JSON.stringify(detail) ?? String(detail)));
  results.push({ name, ok, detail: text.slice(0, 700) });
  say(`${ok ? "PASS" : "FAIL"}  ${name}${text ? `  (${text.slice(0, 700)})` : ""}`);
};
const web = `http://127.0.0.1:${values["web-port"]}`;

// ---- the fixture sites (loopback only; the proxy's test allow maps news.test/shop.test here) ------
const PAGE = (title: string, color: string, body: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>body{font:18px system-ui,sans-serif;margin:0;background:${color};color:#111}main{padding:48px}h1{font-size:44px;margin:0 0 16px}a{display:inline-block;margin-top:24px;padding:12px 20px;background:#111;color:#fff;border-radius:8px;text-decoration:none}</style></head><body><main>${body}</main></body></html>`;
const fixtureHits: Array<string> = [];
const REPORT = "Quarterly report: three stories.\n";
const fixture = http.createServer((req, res) => {
  const host = String(req.headers.host ?? "").split(":")[0]!.toLowerCase();
  fixtureHits.push(`${req.method} ${host}${req.url}`);
  if (host === "news.test") {
    const more = req.url?.startsWith("/more");
    if (req.url === "/report.txt") {
      res.writeHead(200, { "content-type": "text/plain", "content-disposition": 'attachment; filename="report.txt"' }).end(REPORT);
      return;
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(PAGE(more ? "More news" : "Morning news", "#fde68a", more ? `<h1>More news</h1><p>The second page.</p>` : `<h1>Morning news</h1><p>Three stories for today.</p><a id="more" href="/more">More stories</a> <a id="pop" href="http://pop.test/" target="_blank">Pop-up page</a>`));
    return;
  }
  if (host === "pop.test") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(PAGE("Pop-up page", "#bfdbfe", `<h1>Pop-up page</h1><p>Opened in a new tab.</p>`));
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
const TEST_ALLOW = JSON.stringify(["news.test", "shop.test", "pop.test"].map((host) => ({ host, port: 80, to: `127.0.0.1:${values["fixture-port"]}` })));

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
  // Phase 2: the Bot after the owner took over first; a new chat under a saved site rule; a popup; downloads; a denied open.
  peek: (seen) => (seen.length === 0 ? { name: "mcp__computer__preview_snapshot", input: {} } : null),
  ruled: (seen) => (seen.length === 0 ? nav("http://news.test/more") : null),
  popup: (seen) => (seen.length === 0 ? nav("http://news.test/") : seen.length === 1 ? { name: "mcp__computer__preview_click", input: { selector: "#pop" } } : seen.length === 2 ? confirmOf(seen[1]!) : null),
  download: (seen) => (seen.length < 2 ? nav("http://news.test/report.txt") : null),
  deny: (seen) => (seen.length === 0 ? nav("http://deny.test/") : seen.length === 1 ? confirmOf(seen[0]!) : null),
  fresh: (seen) => (seen.length === 0 ? { name: "mcp__computer__preview_status", input: {} } : null),
};
const textOf = (content: unknown): string =>
  typeof content === "string" ? content : Array.isArray(content) ? content.map((block) => (block && typeof block === "object" && (block as { type?: unknown }).type === "text" ? String((block as { text?: unknown }).text ?? "") : "")).join("\n") : "";
/** The tool results in a message, as text. */
const toolResultsOf = (content: unknown): Array<string> =>
  Array.isArray(content) ? content.filter((block) => block && typeof block === "object" && (block as { type?: unknown }).type === "tool_result").map((block) => textOf((block as { content?: unknown }).content)) : [];
/**
 * The tools a request offers the model. Older Claude sends every tool inline in `tools`. Claude
 * 2.1.312 defers MCP tools behind ToolSearch: `tools` holds only the built-ins, ToolSearch and a
 * `defer_loading` placeholder, and the deferred names come as system-reminder text in the user
 * messages, "The following deferred tools are now available via ToolSearch…" (one per line) and,
 * once a server disconnects mid-session, "The following deferred tools are no longer available…".
 * Read in order, so the last word on each name wins. A deferred tool can still be called by name
 * (the stub does), so offered means inline or deferred-and-available.
 */
const DEFERRED_ADDED = /The following deferred tools are now available via ToolSearch[^\n]*\n([\s\S]*?)(?:\n\s*\n|<\/system-reminder>|$)/g;
const DEFERRED_REMOVED = /The following deferred tools are no longer available[^\n]*\n([\s\S]*?)(?:\n\s*\n|<\/system-reminder>|$)/g;
const TOOL_LINE = /^[A-Za-z0-9_.-]+$/;
const offeredTools = (body: { messages?: Array<{ role: string; content: unknown }>; tools?: Array<{ name?: string; defer_loading?: boolean }> }): Array<string> => {
  const offered = new Set((body.tools ?? []).filter((tool) => tool.defer_loading !== true).map((tool) => String(tool.name ?? "")));
  for (const message of body.messages ?? []) {
    if (message.role !== "user") continue;
    const text = [textOf(message.content), ...toolResultsOf(message.content)].join("\n");
    const changes: Array<{ at: number; add: boolean; names: Array<string> }> = [];
    for (const [pattern, add] of [[DEFERRED_ADDED, true], [DEFERRED_REMOVED, false]] as const) {
      for (const match of text.matchAll(pattern)) changes.push({ at: match.index ?? 0, add, names: match[1]!.split("\n").map((line) => line.trim()).filter((line) => TOOL_LINE.test(line)) });
    }
    for (const change of changes.sort((a, b) => a.at - b.at)) for (const name of change.names) change.add ? offered.add(name) : offered.delete(name);
  }
  return [...offered];
};
let requests = 0;
/** What each script's turn saw back (the tool results, in order) and the tools Claude offered. */
const stubSeen: Record<string, Array<string>> = {};
const stubTools: Record<string, Array<string>> = {};
/** Whether that turn's Claude defers tools behind ToolSearch (2.1.312 and later). */
const stubDeferred: Record<string, boolean> = {};
/** The computer tools offered on a turn's first request (before its first call). */
const stubToolsFirst: Record<string, Array<string>> = {};
const stub = http.createServer((req, res) => {
  const chunks: Array<Buffer> = [];
  req.on("data", (chunk) => chunks.push(chunk));
  req.on("end", () => {
    requests += 1;
    if (!(req.url ?? "").startsWith("/v1/messages") || (req.url ?? "").includes("count_tokens")) {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ input_tokens: 10 }));
      return;
    }
    let body: { messages?: Array<{ role: string; content: unknown }>; tools?: Array<{ name?: string; defer_loading?: boolean }> } = {};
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
      stubTools[name] = offeredTools(body).filter((tool) => tool.startsWith("mcp__computer__"));
      if (seen.length === 0) stubToolsFirst[name] = stubTools[name]!;
      stubDeferred[name] = (body.tools ?? []).some((tool) => tool.defer_loading === true || tool.name === "ToolSearch");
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
// The Bots' browser `openbots --dev tools install` put in the dev root's server home (a CI runner
// has no other): linked into this stack's, where the launcher looks first (computer/box.mjs
// findHeadlessShell), so the run never depends on a Playwright cache the host happens to have.
const devBrowser = path.join(os.homedir(), "opne-bots-dev", "t3home", "tools", "chrome-headless-shell");
if (fs.existsSync(devBrowser)) {
  fs.mkdirSync(path.join(scratch, "t3home", "tools"), { recursive: true });
  fs.symlinkSync(devBrowser, path.join(scratch, "t3home", "tools", "chrome-headless-shell"));
}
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
  OPEN_BOTS_WEB_PORT: values["web-port"]!,
  // This private launcher only (a dev one): the fixture sites through the proxy.
  OPEN_BOTS_COMPUTER_TEST_ALLOW: TEST_ALLOW,
};
for (const name of ["OPEN_BOTS_T3_HOME", "OPEN_BOTS_SERVER_HOME", "OPEN_BOTS_T3_PORT"]) delete env[name];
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
/** Waits until `selector` is a control that can be pressed: a click on a disabled one does nothing, and says nothing. */
const pressable = (page: Page, selector: string, ms = 20_000) => waitTrue(page, `!!document.querySelector(${JSON.stringify(`${selector}:not([disabled])`)})`, ms);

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
  // The launcher's own environment, PATH included (its pickup rewrites any other, and that rewrite
  // ends the turn under way: launcherClaudePath), plus the stub's.
  const environment = [...info.value.providerEnvironment.map((entry) => (entry.name === "PATH" ? { name: "PATH", value: launcherClaudePath(entry.value) } : entry)), ...Object.entries(STUB_ENV).map(([name, value]) => ({ name, value }))];
  // From our registration on, the launcher's pickup has nothing to rewrite (checked at the end).
  const supervisorLog = path.join(scratch, "logs", "supervisor.log");
  const pickupFrom = fs.existsSync(supervisorLog) ? fs.statSync(supervisorLog).size : 0;
  const pickupRewrites = () => (fs.existsSync(supervisorLog) ? fs.readFileSync(supervisorLog, "utf8").slice(pickupFrom).split("\n").filter((line) => /providers: updated claude-bots/.test(line)) : []);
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

  const chatNow = (thread: string = threadId) => withT3Script(t3(), (client) => client.threadChat(thread)) as Promise<ThreadChatView>;
  /** Waits for the turn to end (not working, no card open). */
  const turnDone = async (ms = 60_000, thread: string = threadId) => {
    await sleep(1500);
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      const view = await chatNow(thread);
      if (!view.activity.working && view.pending.approvals.length === 0) return true;
      await sleep(400);
    }
    return false;
  };
  const send = (text: string, thread: string = threadId) => withT3Script(t3(), (client) => client.send(thread, text));
  /** A new chat with the Bot (a new Claude session: no grant of the first chat's applies). */
  const newChat = async (title: string) => withT3Script(t3(), (client) => client.launchThread({ projectId, title, model: MODEL, runtimeMode: "approval-required" }));
  const CARD = `[...document.querySelectorAll('[data-testid=approval-card]')].find((card) => card.innerText.includes('Allow this in the browser?'))`;
  const cardInfo = () => chat.evaluate(`(() => { const card = ${CARD}; if (!card) return null; const site = card.querySelector('[data-testid=approval-site-allow]'); return { text: card.innerText, actions: [...card.querySelectorAll('[data-decision]')].map((button) => button.dataset.decision), site: site ? site.innerText.trim() : null }; })()`) as Promise<{ text: string; actions: Array<string>; site: string | null } | null>;
  /**
   * The card, answered through bot-web: its summary checked, the token nowhere in the page. A
   * navigation's card offers Allow once, Allow for this site and Deny (never "Always allow").
   * `decision`: accept (Allow once), site (Allow for this site) or decline (Deny).
   */
  const approveCard = async (label: string, summary: string, token: () => string | null, { shotName, decision = "accept" }: { shotName?: string; decision?: "accept" | "site" | "decline" } = {}) => {
    const shown = await waitTrue(chat, `!!(${CARD})`, 60_000);
    // The site button waits on the launcher's rule check.
    if (shown) await waitTrue(chat, `!!(${CARD})?.querySelector('[data-testid=approval-site-allow]')`, 10_000);
    const card = shown ? await cardInfo() : null;
    check(`${label}: the card reads "Allow this in the browser?" with the host's summary`, card !== null && card.text.includes(summary), card ?? "no card");
    check(`${label}: it offers Allow once, Allow for this site and Deny (no "Always allow")`, card !== null && card.actions.includes("accept") && card.actions.includes("decline") && card.site === "Allow for this site" && !/Always allow/i.test(card.text), card);
    const value = token();
    const page = (await chat.evaluate(`({ text: document.body.innerText, html: document.documentElement.outerHTML })`)) as { text: string; html: string };
    check(`${label}: the token is nowhere in the page (text or markup)`, value !== null && !page.text.includes(value) && !page.html.includes(value) && !/"token"\s*:\s*"cu_/.test(page.text), value ?? "no token seen by the stub");
    // "View full request" too (docs/hld/computer-use.md `preview_confirm`), when the card has it.
    const opened = (await chat.evaluate(`(() => { const button = (${CARD})?.querySelector('[data-testid=approval-view-request]'); if (!button) return false; button.click(); return true; })()`)) as boolean;
    if (opened) {
      await sleep(600);
      const full = (await chat.evaluate(`document.body.innerText + document.documentElement.outerHTML`)) as string;
      check(`${label}: "View full request" doesn't show the token either`, value !== null && !full.includes(value), opened);
      await chat.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
      await sleep(300);
    }
    if (shotName) {
      await chat.evaluate(`(${CARD})?.scrollIntoView({ block: 'center' })`);
      await shot(chat, shotName);
    }
    const selector = decision === "site" ? "[data-testid=approval-site-allow]" : `[data-decision=${decision}]`;
    const clicked = (await chat.evaluate(`(() => { const button = (${CARD})?.querySelector(${JSON.stringify(selector)}); if (!button) return false; button.click(); return true; })()`)) as boolean;
    check(`${label}: ${decision === "site" ? "Allow for this site" : decision === "accept" ? "Allow once" : "Deny"} pressed in bot-web`, clicked);
  };
  const tokenSeen = (script: string, at = 0) => () => /token "(cu_[A-Za-z0-9_-]{22})"/.exec(stubSeen[script]?.[at] ?? "")?.[1] ?? null;
  const browserRules = async () => {
    const listed = await control.rules.list(slug);
    return listed.ok ? listed.value.rules.filter((rule) => rule.kind === "browser-site").map((rule) => ({ id: rule.id, site: String((rule.match as { site?: unknown }).site ?? "") })) : [];
  };
  const viewState = (target: Page) => target.evaluate(`document.querySelector('[data-testid=computer-view]')?.dataset.state`) as Promise<string | undefined>;
  /** Types into the address field and presses Enter (real key events: the field's own handler). */
  const typeAddress = async (target: Page, text: string) => {
    await target.evaluate(`(() => { const input = document.querySelector('[data-testid=computer-address]'); input.focus(); input.select(); return true; })()`);
    await target.send("Input.insertText", { text });
    await sleep(200);
    for (const type of ["keyDown", "keyUp"]) await target.send("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, ...(type === "keyDown" ? { text: "\r" } : {}) });
  };
  const statusNow = async () => {
    const status = await control.computer.status(slug);
    return status.ok ? status.value : null;
  };
  const waitStatus = async (test: (status: NonNullable<Awaited<ReturnType<typeof statusNow>>>) => boolean, ms = 20_000) => {
    const deadline = Date.now() + ms;
    let last = await statusNow();
    while (Date.now() < deadline) {
      if (last !== null && test(last)) return last;
      await sleep(300);
      last = await statusNow();
    }
    return last;
  };
  const painted = `(() => { const canvas = document.querySelector('[data-testid=computer-screen]'); if (!canvas || canvas.width < 10 || canvas.classList.contains('opacity-0')) return false; const blank = document.createElement('canvas'); blank.width = canvas.width; blank.height = canvas.height; return canvas.toDataURL() !== blank.toDataURL(); })()`;

  // ---- first: Take over before the Bot opened anything --------------------------------------------
  const computerUrl = `${web}/bots/${slug}/computer`;
  const page = await chrome.newPage({ width: 1440, height: 900 });
  await page.goto(computerUrl);
  await page.waitFor("[data-testid=computer-view]", { timeout: 30_000 });
  const firstBefore = await statusNow();
  const takeShown = await waitTrue(page, `document.querySelector('[data-testid=computer-take]')?.dataset.state === 'idle' && !document.querySelector('[data-testid=computer-take]').disabled`, 15_000);
  check("first: Take over shows while the Computer is on, before the browser runs", takeShown && firstBefore !== null && firstBefore.running === false, { running: firstBefore?.running, state: await viewState(page) });
  await page.click("[data-testid=computer-take]");
  const firstHeld = await waitTrue(page, `document.querySelector('[data-testid=computer-view]')?.dataset.state === 'control'`, 40_000);
  const firstStatus = await statusNow();
  check("first: pressing it starts the browser on a blank page and gives you the controller", firstHeld && firstStatus !== null && firstStatus.controller === "you" && firstStatus.running === true && (firstStatus.url === "about:blank" || firstStatus.url === null), firstStatus && { controller: firstStatus.controller, running: firstStatus.running, url: firstStatus.url });
  const address = (await page.evaluate(`(() => { const input = document.querySelector('[data-testid=computer-address]'); return input ? { value: input.value, placeholder: input.placeholder } : null; })()`)) as { value: string; placeholder: string } | null;
  check(`first: an empty address field "Type an address" while you hold it`, address !== null && address.value === "" && address.placeholder === "Type an address", address);
  if (shotsDir) {
    for (const dark of [true, false]) {
      const themed = await chrome.newPage({ width: 1440, height: 900, dark });
      await themed.goto(computerUrl);
      await waitTrue(themed, `document.querySelector('[data-testid=computer-view]')?.dataset.state === 'control'`, 15_000);
      await waitTrue(themed, painted, 15_000);
      await shot(themed, `takeover-first-${dark ? "dark" : "light"}`);
      await themed.close();
    }
  }
  await typeAddress(page, "http://127.0.0.1:9/");
  const localRefused = await waitTrue(page, `(document.querySelector('[data-testid=computer-address-error]')?.innerText ?? '').includes('on this computer or its network')`, 10_000);
  check("first: a local address typed there is refused with the sentence (nothing opened)", localRefused, await page.evaluate(`document.querySelector('[data-testid=computer-address-error]')?.innerText ?? null`));
  const hitsFirst = fixtureHits.length;
  await typeAddress(page, "http://news.test/");
  const ownerOpened = await waitStatus((status) => status.url === "http://news.test/");
  check("first: the address you type opens there (no card: your own browsing)", ownerOpened?.url === "http://news.test/" && fixtureHits.slice(hitsFirst).some((hit) => hit === "GET news.test/") && (ownerOpened?.pending ?? []).length === 0, { url: ownerOpened?.url, hits: fixtureHits.slice(hitsFirst) });
  const ownerLog = await waitTrue(page, `(document.querySelector('[data-testid=computer-log]')?.innerText ?? '').includes('You opened http://news.test/')`, 10_000);
  check(`first: the steps say "You opened http://news.test/"`, ownerLog, await page.evaluate(`document.querySelector('[data-testid=computer-log]')?.innerText ?? null`));
  if (shotsDir) await shot(page, "takeover-address");
  await page.click("[data-testid=computer-release]");
  const firstBack = await waitStatus((status) => status.controller === "agent", 15_000);
  check("first: Give back hands it to the Bot", firstBack?.controller === "agent", firstBack?.controller);
  await send("SCRIPT-peek");
  check("first: the turn finishes", await turnDone());
  check("first: the Bot's snapshot sees the page you opened (Morning news)", (stubSeen.peek?.[0] ?? "").includes("Morning news"), (stubSeen.peek?.[0] ?? "").slice(0, 300));

  // ---- open: gate, card (Allow for this site), replay, snapshot with a thumbnail --------------------
  await send("SCRIPT-open");
  await approveCard("open", "Open news.test? http://news.test/", tokenSeen("open"), { shotName: "site-card", decision: "site" });
  check("open: the turn finishes", await turnDone(90_000));
  check("open: Claude offered the computer's tools (and no preview_open)", (stubTools.open ?? []).includes("mcp__computer__preview_navigate") && (stubTools.open ?? []).includes("mcp__computer__preview_confirm") && !(stubTools.open ?? []).includes("mcp__computer__preview_open"), stubTools.open);
  const openSeen = stubSeen.open ?? [];
  check("open: the navigate answered needs_approval with a token and the summary", /needs the owner's approval/.test(openSeen[0] ?? "") && /token "cu_/.test(openSeen[0] ?? "") && (openSeen[0] ?? "").includes('summary "Open news.test? http://news.test/"'), openSeen[0]);
  check("open: after Allow for this site, the confirm replayed the navigation", /^Allowed by the owner\. Opened http:\/\/news\.test\//.test(openSeen[1] ?? ""), openSeen[1]);
  check("open: the snapshot answered with the page and a screenshot name", (openSeen[2] ?? "").includes("Morning news") && /Screenshot: toolu_stub_open_2_\d+\.jpg/.test(openSeen[2] ?? ""), (openSeen[2] ?? "").slice(-300));
  check("open: the fixture site was reached through the proxy", fixtureHits.some((hit) => hit.startsWith("GET news.test/")), fixtureHits);
  const newsRules = await browserRules();
  check("open: Allow for this site saved a browser-site rule for news.test", newsRules.some((rule) => rule.site === "news.test"), newsRules);
  const shotName = /Screenshot: (toolu_stub_open_2_\d+\.jpg)/.exec(openSeen[2] ?? "")?.[1] ?? null;
  const shotFile = shotName ? path.join(scratch, "computer", slug, "shots", shotName) : null;
  check("open: shots/<nativeId>.jpg is on disk (a JPEG)", shotFile !== null && fs.existsSync(shotFile) && fs.readFileSync(shotFile).subarray(0, 2).toString("hex") === "ffd8", shotFile);
  // The chat: expand the run's folds, then the step rows and the thumbnail.
  const expand = `(() => { for (const button of document.querySelectorAll('[data-testid=worked-toggle][aria-expanded=false], [data-testid=step-group][aria-expanded=false]')) button.click(); return true; })()`;
  const stepListText = async () => {
    await chat.evaluate(expand);
    await sleep(600);
    await chat.evaluate(expand);
    return (await chat.evaluate(`[...document.querySelectorAll('[data-testid=step-list]')].map((list) => list.innerText).join(' | ')`)) as string;
  };
  await stepListText();
  const expected = [computerStepText("mcp__computer__preview_navigate", { url: "http://news.test/" }, "allowed"), computerStepText("mcp__computer__preview_snapshot", { includeImage: true })].filter((text): text is string => text !== null);
  const stepsShown = await waitTrue(chat, `(() => { const text = [...document.querySelectorAll('[data-testid=step-list]')].map((list) => list.innerText).join('\\n'); return ${JSON.stringify(expected)}.every((label) => text.includes(label)); })()`, 15_000);
  const stepText = await stepListText();
  check(`open: the chat shows the step rows (${expected.join(", ")})`, stepsShown && expected[0] === "Went to news.test", stepText.slice(0, 400));
  check(`open: once allowed, the navigate no longer reads "Asked to open news.test"`, !stepText.includes("Asked to open news.test"), stepText.slice(0, 400));
  const thumb = await waitTrue(chat, `(() => { const img = document.querySelector('[data-testid=computer-shot] img'); return !!img && img.complete && img.naturalWidth > 0; })()`, 15_000);
  const thumbInfo = await chat.evaluate(`(() => { const img = document.querySelector('[data-testid=computer-shot] img'); return img ? { w: img.naturalWidth, h: img.naturalHeight, alt: img.alt } : null; })()`);
  check("open: the snapshot's tool row has its thumbnail (loaded, naturalWidth > 0)", thumb, thumbInfo);
  if (thumb) {
    await chat.evaluate(`document.querySelector('[data-testid=computer-shot]')?.scrollIntoView({ block: 'center' })`);
    await shot(chat, "chat-thumbnail");
  }
  const noToken = (await chat.evaluate(`!/cu_[A-Za-z0-9_-]{22}/.test(document.body.innerText + document.documentElement.outerHTML)`)) as boolean;
  check("open: no token anywhere in the chat after the run", noToken);

  // ---- ruled: a new chat (a new session, no grant) opens the ruled site with no card -------------
  const threadB = await newChat("Scout, again");
  await send("SCRIPT-ruled", threadB);
  let ruledCard: unknown = null;
  const ruledDeadline = Date.now() + 8_000;
  while (Date.now() < ruledDeadline && ruledCard === null) {
    const pending = (await chatNow(threadB)).pending.approvals;
    if (pending.length > 0) ruledCard = pending.map((approval) => ({ kind: approval.requestKind, prompt: approval.prompt }));
    else await sleep(300);
  }
  check("ruled: no card asks in the new chat", ruledCard === null, ruledCard);
  check("ruled: the turn finishes", await turnDone(60_000, threadB));
  check("ruled: the new session's navigate to news.test answers without needs_approval (Opened)", /^Opened http:\/\/news\.test\/more/.test(stubSeen.ruled?.[0] ?? "") && !/needs the owner's approval/.test(stubSeen.ruled?.[0] ?? ""), stubSeen.ruled?.[0]);
  const ruledSteps = await statusNow();
  check(`ruled: the steps say "(allowed for this site)"`, (ruledSteps?.steps ?? []).some((step) => step.text === "Opened http://news.test/more (allowed for this site)"), (ruledSteps?.steps ?? []).slice(-3).map((step) => step.text));
  // The page reads the Bot's rules when it opens (a rule saved from a card while it is open shows on the next open).
  await page.goto(computerUrl);
  await page.waitFor("[data-testid=computer-view]", { timeout: 30_000 });
  const sitesShown = await waitTrue(page, `!!document.querySelector('[data-testid=computer-sites] [data-testid=computer-site][data-site="news.test"]')`, 15_000);
  check(`ruled: the Computer page lists news.test under "Sites this Bot may use"`, sitesShown, await page.evaluate(`document.querySelector('[data-testid=computer-sites]')?.innerText ?? null`));

  // ---- page: Details › Computer ------------------------------------------------------------------
  await page.goto(computerUrl);
  await page.waitFor("[data-testid=computer-view]", { timeout: 30_000 });
  check("page: the live page is visible (a painted frame)", await waitTrue(page, painted, 25_000), await viewState(page));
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

  // ---- panel: the Bot panel's Computer tab (shell design §4.1) -----------------------------------
  // The browser is open: the tab paints it live, only while the tab can be seen (`data-frames` on its
  // canvas counts the frames painted, `data-streaming` says it streams), on the stream it shares with
  // the Computer page. Take over and Give back from the tab as on the page.
  const TAB = "[data-testid=computer-tab-view]";
  const SCREEN = `${TAB} [data-testid=computer-screen]`;
  const openPanel = async () => {
    // Open or not by the pill's own state: a panel left open shows its loading lines before its code is in.
    if ((await page.evaluate(`document.querySelector('[data-testid=chat-pill-toggle]')?.getAttribute('aria-pressed')`)) !== "true") await page.click("[data-testid=chat-pill-toggle]");
    // The panel opens on Details: the Computer tab is its own (shell design §4).
    await waitTrue(page, `!!document.querySelector('[data-testid=bot-panel-tab-computer]')`, 15_000);
    await page.click("[data-testid=bot-panel-tab-computer]");
    await waitTrue(page, `!!document.querySelector('${TAB}')`, 15_000);
    await page.evaluate(`document.querySelector('${TAB}')?.scrollIntoView({ block: 'center' })`);
  };
  await page.goto(`${web}/bots/${slug}`);
  await page.waitFor("[data-testid=composer]", { timeout: 30_000 });
  await openPanel();
  const tabLive = await waitTrue(page, `document.querySelector('${TAB}')?.dataset.state === 'live'`, 20_000);
  check("panel: the Computer tab shows the open browser live", tabLive, await page.evaluate(`document.querySelector('${TAB}')?.innerText ?? null`));
  const framesNow = () => page.evaluate(`Number(document.querySelector('${SCREEN}')?.dataset.frames ?? 0)`) as Promise<number>;
  check("panel: it paints a frame of it", await waitTrue(page, `Number(document.querySelector('${SCREEN}')?.dataset.frames ?? 0) > 0`, 20_000), await framesNow());
  const firstFrameAt = Date.now();
  check("panel: it says who has it, with Take over", (await page.evaluate(`document.querySelector('${TAB} [data-testid=computer-status]')?.textContent`)) !== null && (await page.evaluate(`!!document.querySelector('${TAB} [data-testid=computer-take]')`)) === true);
  // Frames flow (review G2 R1): the owner takes the browser from the tab and moves it between the
  // fixture's pages (a new picture each time), so the counts below measure real frames. The page's own
  // frame polls are counted from its resource timings (`…/computer/frame?after=N`): one loop asks each `after` once.
  await page.evaluate("performance.setResourceTimingBufferSize(10000)");
  // Take over is disabled until the panel's stream is connected (ComputerTab.tsx), which under load comes after the first frame.
  const takeReady = await pressable(page, `${TAB} [data-testid=computer-take]`);
  say(`panel: Take over could be pressed ${Date.now() - firstFrameAt} ms after the first frame painted`);
  check("panel: Take over can be pressed once the stream is connected", takeReady, await page.evaluate(`document.querySelector('${TAB} [data-testid=computer-status]')?.textContent ?? null`));
  await page.click(`${TAB} [data-testid=computer-take]`);
  const tookInTab = await waitTrue(page, `document.querySelector('${TAB} [data-testid=computer-live]')?.dataset.controller === 'you'`, 15_000);
  const tookStatus = await control.computer.status(slug);
  check("panel: Take over in the tab hands the browser to the owner", tookInTab && tookStatus.ok && tookStatus.value.controller === "you", tookStatus.ok ? tookStatus.value.controller : tookStatus.error);
  let flip = 0;
  const moves: Array<string> = [];
  const move = async (times: number) => {
    for (let index = 0; index < times; index += 1) {
      flip += 1;
      const moved = await control.computer.input(slug, { type: "navigate", url: flip % 2 === 0 ? "http://news.test/" : "http://news.test/more" });
      moves.push(moved.ok ? "ok" : `${moved.status} ${moved.error}`);
      await sleep(400);
    }
  };
  const framePolls = () => page.evaluate(`performance.getEntriesByType("resource").map((entry) => entry.name).filter((name) => name.includes("/computer/frame"))`) as Promise<Array<string>>;
  const panelBefore = await framesNow();
  await move(10);
  const panelAfter = await framesNow();
  check("panel: while visible its frame count rises as the screen changes", panelAfter - panelBefore >= 2, { panelBefore, panelAfter });
  // A hidden tab: the counter stands still while the screen keeps changing, and the stream lets go.
  await page.evaluate(`(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); })()`);
  await sleep(600);
  const hiddenAt = await framesNow();
  const pollsHidden = (await framePolls()).length;
  await move(6);
  const hiddenPolls = (await framePolls()).length - pollsHidden;
  check("panel: a hidden tab paints nothing (the counter stands still while the screen changes, no stream)", (await framesNow()) === hiddenAt && (await page.evaluate(`!document.querySelector('${SCREEN}')?.hasAttribute('data-streaming')`)) === true && hiddenPolls <= 1, { hiddenAt, now: await framesNow(), hiddenPolls });
  await page.evaluate(`(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' }); document.dispatchEvent(new Event('visibilitychange')); })()`);
  check("panel: back in view, it streams again", await waitTrue(page, `document.querySelector('${SCREEN}')?.hasAttribute('data-streaming') === true`, 10_000));
  const resumedAt = await framesNow();
  await move(5);
  check("panel: …and its count rises again", (await framesNow()) - resumedAt >= 1, { resumedAt, now: await framesNow() });
  // Closing the panel ends the stream: no more frame polls while the screen keeps changing.
  await page.click("[data-testid=details-close]");
  await sleep(800);
  const pollsClosed = (await framePolls()).length;
  await move(6);
  const closedPolls = (await framePolls()).length - pollsClosed;
  check("panel: closing the panel ends the stream (no frame polls while the screen changes)", closedPolls <= 1 && (await page.evaluate(`!document.querySelector('${TAB}')`)) === true, { closedPolls });
  // Full screen opens the Computer page over the open panel: one stream for both (each `after` asked once).
  await openPanel();
  await waitTrue(page, `document.querySelector('${SCREEN}')?.hasAttribute('data-streaming') === true`, 10_000);
  await page.click(`${TAB} [data-testid=computer-expand]`);
  check("panel: Full screen opens the Computer page", await waitTrue(page, `location.pathname.endsWith('/computer') && !!document.querySelector('[data-testid=computer-view]')`, 15_000), await page.evaluate("location.pathname"));
  await waitTrue(page, painted, 20_000);
  const pollsBoth = (await framePolls()).length;
  await move(8);
  const bothPolls = (await framePolls()).slice(pollsBoth).map((name) => new URL(name).searchParams.get("after"));
  const repeated = bothPolls.filter((after, index) => bothPolls.indexOf(after) !== index);
  check("panel: the Computer page and the panel share one stream (each frame asked for once)", bothPolls.length >= 2 && repeated.length === 0, { polls: bothPolls, repeated, moves: moves.slice(-8) });
  // Back to the chat: Give back from the tab.
  await page.goto(`${web}/bots/${slug}`);
  await page.waitFor("[data-testid=composer]", { timeout: 30_000 });
  await openPanel();
  await waitTrue(page, `!!document.querySelector('${TAB} [data-testid=computer-release]')`, 15_000);
  await page.click(`${TAB} [data-testid=computer-release]`);
  const gaveBackInTab = await waitTrue(page, `document.querySelector('${TAB} [data-testid=computer-live]')?.dataset.controller === 'agent'`, 15_000);
  const gaveStatus = await control.computer.status(slug);
  // What the tab showed, so a failure says which half was wrong (the server's controller, or the panel's view of it).
  const tabShown = gaveBackInTab ? null : await page.evaluate(`(() => { const live = document.querySelector('${TAB} [data-testid=computer-live]'); const release = document.querySelector('${TAB} [data-testid=computer-release]'); return { live: live ? live.dataset.controller ?? null : 'missing', release: release ? (release.disabled ? 'disabled' : 'enabled') : 'gone', text: document.querySelector('${TAB}')?.innerText?.slice(0, 200) ?? null }; })()`);
  check("panel: Give back in the tab hands it back to the Bot", gaveBackInTab && gaveStatus.ok && gaveStatus.value.controller === "agent", { server: gaveStatus.ok ? gaveStatus.value.controller : gaveStatus.error, tab: tabShown });
  // The sections below drive the Computer page.
  await page.goto(computerUrl);
  await waitTrue(page, painted, 20_000);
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

  // ---- popup: a Bot's click opens another site in a new tab: gated, then a second tab ------------
  await send("SCRIPT-popup");
  await approveCard("popup", "Open pop.test? http://pop.test/", tokenSeen("popup", 1), { shotName: "confirm-card" });
  check("popup: the turn finishes", await turnDone(90_000));
  const popSeen = stubSeen.popup ?? [];
  check("popup: the click on a target=_blank link to pop.test answered needs_approval (nothing opened yet)", /needs the owner's approval/.test(popSeen[1] ?? "") && (popSeen[1] ?? "").includes('summary "Open pop.test? http://pop.test/"'), popSeen[1]);
  check("popup: after Allow, it opened as a second tab; the Bot keeps its own", /The page opened a new tab \(http:\/\/pop\.test\/\); the owner can see it\. You keep this tab\./.test(popSeen[2] ?? "") && fixtureHits.some((hit) => hit === "GET pop.test/"), popSeen[2]);
  const twoTabs = await waitStatus((status) => status.tabs.length === 2, 15_000);
  check("popup: the status lists two tabs, the Bot's on news.test, the other on pop.test", twoTabs?.tabs.length === 2 && twoTabs.tabs.some((tab) => tab.bot && tab.site === "news.test") && twoTabs.tabs.some((tab) => !tab.bot && tab.site === "pop.test"), twoTabs?.tabs);
  const strip = await waitTrue(page, `document.querySelectorAll('[data-testid=computer-tabs] [data-testid=computer-tab]').length === 2`, 15_000);
  const stripInfo = await page.evaluate(`[...document.querySelectorAll('[data-testid=computer-tab]')].map((tab) => ({ tab: tab.dataset.tab, bot: tab.hasAttribute('data-bot'), viewing: tab.hasAttribute('data-viewing'), text: tab.innerText }))`);
  check(`popup: the tab strip shows two tabs, data-bot on one ("Bot's tab")`, strip && Array.isArray(stripInfo) && (stripInfo as Array<{ bot: boolean; viewing: boolean; text: string }>).filter((tab) => tab.bot).length === 1 && (stripInfo as Array<{ bot: boolean; viewing: boolean; text: string }>).some((tab) => tab.bot && tab.viewing && tab.text.includes("Bot's tab")), stripInfo);
  if (shotsDir) await shot(page, "tabs");

  // ---- held: Take over, the Bot pauses, Give back ---------------------------------------------
  await waitTrue(page, `!!document.querySelector('[data-testid=computer-take]:not([disabled])')`, 15_000);
  await page.click("[data-testid=computer-take]");
  const held = await waitTrue(page, `document.querySelector('[data-testid=computer-view]')?.dataset.state === 'control'`, 15_000);
  const heldStatus = await control.computer.status(slug);
  check("held: Take over gives the controller to you", held && heldStatus.ok && heldStatus.value.controller === "you", heldStatus.ok ? heldStatus.value.controller : heldStatus.error);
  const heldCaption = (await page.evaluate(`document.querySelector('[data-testid=computer-caption]')?.innerText ?? ''`)) as string;
  check(`held: the page says "You're using the computer"`, heldCaption.startsWith("You're using the computer"), heldCaption);
  const heldMark = fixtureHits.length;
  await send("SCRIPT-held");
  check("held: the turn finishes", await turnDone());
  check("held: the Bot's preview_click answered owner_has_control (it waits)", (stubSeen.held?.[0] ?? "").includes("The owner is using the computer. Wait, then try again."), stubSeen.held?.[0]);
  check("held: the page did not change while held", !fixtureHits.slice(heldMark).some((hit) => hit.includes("news.test/more")), fixtureHits.slice(heldMark));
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
  const closeShown = await waitTrue(page, `!!document.querySelector('[data-testid=computer-tab-close]')`, 10_000);
  if (closeShown) await page.click("[data-testid=computer-tab-close]");
  const oneTab = await waitStatus((status) => status.tabs.length === 1, 15_000);
  check("held: while you hold it, the other tab closes from the strip (the Bot's stays)", closeShown && oneTab?.tabs.length === 1 && oneTab.tabs[0]!.bot === true, oneTab?.tabs);
  await waitTrue(page, `!!document.querySelector('[data-testid=computer-release]')`, 10_000);
  await page.click("[data-testid=computer-release]");
  const released = await waitTrue(page, `document.querySelector('[data-testid=computer-view]')?.dataset.state === 'watching'`, 15_000);
  const backStatus = await control.computer.status(slug);
  check("held: Give back hands it to the Bot again", released && backStatus.ok && backStatus.value.controller === "agent", backStatus.ok ? backStatus.value.controller : backStatus.error);
  await send("SCRIPT-click");
  check("held: the turn after Give back finishes", await turnDone());
  check("held: the next act works (Clicked, now at news.test/more)", /^Clicked "More stories"\..*news\.test\/more/.test(stubSeen.click?.[0] ?? ""), stubSeen.click?.[0]);

  // ---- download: into the quarantine, Save to the Bot folder, Delete ------------------------------
  await send("SCRIPT-download");
  check("download: the turn finishes", await turnDone());
  check("download: the Bot reads that the page downloaded report.txt and the owner can save it", (stubSeen.download ?? []).length === 2 && (stubSeen.download ?? []).every((text) => /The page downloaded report\.txt( and stayed on \S+)?; the owner can save it to your folder\./.test(text)), stubSeen.download);
  const twoDone = await waitStatus((status) => status.downloads.filter((entry) => entry.state === "done").length === 2, 15_000);
  const dls = twoDone?.downloads ?? [];
  const quarantine = path.join(scratch, "computer", slug, "downloads");
  const modes = dls.map((entry) => {
    try {
      return (fs.statSync(path.join(quarantine, entry.id)).mode & 0o777).toString(8);
    } catch {
      return "missing";
    }
  });
  check("download: two downloads in the quarantine (<state>/computer/<bot>/downloads), each 0600", dls.length === 2 && dls.every((entry) => entry.name === "report.txt" && entry.site === "news.test" && entry.size === REPORT.length) && modes.every((mode) => mode === "600"), { dls, modes });
  const listed = await waitTrue(page, `document.querySelectorAll('[data-testid=computer-downloads] [data-testid=computer-download][data-state=done]').length === 2`, 15_000);
  check("download: the Computer page lists both under Downloads", listed, await page.evaluate(`document.querySelector('[data-testid=computer-downloads]')?.innerText ?? null`));
  if (shotsDir) {
    await page.evaluate(`document.querySelector('[data-testid=computer-downloads]')?.scrollIntoView({ block: 'center' })`);
    await shot(page, "downloads");
  }
  const [keep, drop] = dls;
  if (keep && drop) {
    await pressable(page, `[data-testid=computer-download][data-download="${keep.id}"] [data-testid=computer-download-save]`);
    await page.click(`[data-testid=computer-download][data-download="${keep.id}"] [data-testid=computer-download-save]`);
    const savedShown = await waitTrue(page, `(document.querySelector('[data-testid=computer-download][data-download="${keep.id}"] [data-testid=computer-download-saved]')?.innerText ?? '').includes('downloads/report.txt')`, 15_000);
    const savedFile = path.join(folder, "downloads", "report.txt");
    const savedMode = fs.existsSync(savedFile) ? (fs.statSync(savedFile).mode & 0o777).toString(8) : null;
    check(`download: Save copies it into the Bot folder's downloads/ ("Saved to downloads/report.txt"), 0600`, savedShown && savedMode === "600" && fs.readFileSync(savedFile, "utf8") === REPORT, { saved: await page.evaluate(`document.querySelector('[data-testid=computer-download-saved]')?.innerText ?? null`), savedMode });
    await pressable(page, `[data-testid=computer-download][data-download="${drop.id}"] [data-testid=computer-download-delete]`);
    await page.click(`[data-testid=computer-download][data-download="${drop.id}"] [data-testid=computer-download-delete]`);
    const deleted = await waitTrue(page, `!document.querySelector('[data-testid=computer-download][data-download="${drop.id}"]') && !!document.querySelector('[data-testid=computer-download][data-download="${keep.id}"]')`, 15_000);
    check("download: Delete removes one (the page, the status and its file); the other stays", deleted && !fs.existsSync(path.join(quarantine, drop.id)) && fs.existsSync(path.join(quarantine, keep.id)) && !((await statusNow())?.downloads ?? []).some((entry) => entry.id === drop.id), (await statusNow())?.downloads);
  } else check("download: Save and Delete", false, "fewer than two downloads");

  // ---- deny: a navigate the owner denies reads "Asked to open" --------------------------------------
  await send("SCRIPT-deny");
  await approveCard("deny", "Open deny.test? http://deny.test/", tokenSeen("deny"), { decision: "decline" });
  check("deny: the turn finishes", await turnDone(90_000));
  const deniedSteps = await (async () => {
    const deadline = Date.now() + 15_000;
    let text = "";
    while (Date.now() < deadline) {
      text = await stepListText();
      if (text.includes("Asked to open deny.test")) break;
      await sleep(500);
    }
    return text;
  })();
  check(`deny: the chat labels the denied navigate "Asked to open deny.test" (and the allowed one "Went to news.test")`, deniedSteps.includes("Asked to open deny.test") && !deniedSteps.includes("Went to deny.test") && deniedSteps.includes("Went to news.test"), deniedSteps.slice(0, 600));

  // ---- shop: a second site asks again; its cookie shows as Signed in to; Sites; Sign out -------------
  await send("SCRIPT-shop");
  await approveCard("shop", "Open shop.test? http://shop.test/", tokenSeen("shop"), { decision: "site" });
  check("shop: the turn finishes", await turnDone(90_000));
  check("shop: a site not granted yet asked again, then opened after Allow for this site", /needs the owner's approval/.test(stubSeen.shop?.[0] ?? "") && /^Allowed by the owner\. Opened http:\/\/shop\.test\//.test(stubSeen.shop?.[1] ?? ""), stubSeen.shop);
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
  await page.goto(computerUrl);
  await page.waitFor("[data-testid=computer-view]", { timeout: 30_000 });
  const bothSites = await waitTrue(page, `['news.test', 'shop.test'].every((site) => !!document.querySelector('[data-testid=computer-site][data-site="' + site + '"]'))`, 15_000);
  check("sites: the page lists news.test and shop.test (the API's browser-site rules)", bothSites && (await browserRules()).map((rule) => rule.site).sort().join(",") === "news.test,shop.test", await browserRules());
  if (shotsDir) {
    for (const dark of [true, false]) {
      const phone = await chrome.newPage({ width: 390, height: 844, dark });
      await phone.goto(computerUrl);
      await waitTrue(phone, painted, 25_000);
      await shot(phone, `phone-390-${dark ? "dark" : "light"}`);
      await phone.evaluate(`document.querySelector('[data-testid=computer-settings]')?.scrollIntoView({ block: 'start' })`);
      await shot(phone, `phone-390-settings-${dark ? "dark" : "light"}`);
      await phone.close();
    }
  }
  await pressable(page, `[data-testid=computer-site][data-site="news.test"] [data-testid=computer-site-remove]`);
  await page.click(`[data-testid=computer-site][data-site="news.test"] [data-testid=computer-site-remove]`);
  const removed = await waitTrue(page, `!document.querySelector('[data-testid=computer-site][data-site="news.test"]') && !!document.querySelector('[data-testid=computer-site][data-site="shop.test"]')`, 15_000);
  check("sites: Remove takes news.test off (page and rules); shop.test stays", removed && (await browserRules()).map((rule) => rule.site).join(",") === "shop.test", await browserRules());
  await pressable(page, "[data-testid=computer-sign-out]");
  await page.click("[data-testid=computer-sign-out]");
  const asked = await waitTrue(page, `!!document.querySelector('[data-testid=computer-sign-out-ask] [data-testid=signout-forget-sites]')`, 5_000);
  check(`sign out: it asks, with "Also forget the sites this Bot may use" (the Bot has a saved site)`, asked, await page.evaluate(`document.querySelector('[data-testid=computer-sign-out-ask]')?.innerText ?? null`));
  await page.click("[data-testid=signout-forget-sites]");
  await sleep(300);
  await pressable(page, "[data-testid=computer-sign-out-confirm]");
  await page.click("[data-testid=computer-sign-out-confirm]");
  const gone = await waitTrue(page, `!document.querySelector('[data-testid=computer-signed-in]')`, 15_000);
  const afterSignOut = await control.computer.status(slug);
  check("sign out: Sign out of every site empties Signed in to (page and API)", gone && afterSignOut.ok && afterSignOut.value.signedIn.length === 0, afterSignOut.ok ? afterSignOut.value.signedIn : afterSignOut.error);
  check("sign out: the browser's cookies are gone from disk (the profile was wiped)", !fs.existsSync(path.join(scratch, "computer", slug, "profile", "Default", "Cookies")), fs.readdirSync(path.join(scratch, "computer", slug, "profile")));
  const sitesGone = await waitTrue(page, `!document.querySelector('[data-testid=computer-sites]')`, 10_000);
  check("sign out: with the box ticked, the sites are forgotten too (no browser-site rule left; the list is gone)", sitesGone && (await browserRules()).length === 0, await browserRules());

  // ---- off: the UI switch, then the tool and the settings ---------------------------------------
  await pressable(page, "[data-testid=computer-switch]");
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
  check("off: the Bot's folder settings deny only preview_confirm (not the whole server: a running session keeps its tools)", folderDeny().includes("mcp__computer__preview_confirm") && !folderDeny().includes("mcp__computer"), folderDeny().filter((rule) => rule.startsWith("mcp__")));
  await sleep(4000); // Claude's settings watcher debounces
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
  // Some Claude versions keep a running session's computer server after Off (2.1.303, measured), so
  // the call reaches it and the server answers. Others disconnect it once the settings drop it
  // (2.1.282 with inline tools, 2.1.312 with deferred ones: its reminder lists them as "no longer
  // available"), and a call answers "No such tool available". Either way it fails closed; which one
  // is decided by what the turn offered before its call.
  const keptTools = stubToolsFirst.status?.includes("mcp__computer__preview_status") === true;
  check(
    keptTools
      ? `off: the running session's tool answers "The computer is off for this Bot." (the session kept its tools)`
      : `off: the running session dropped the computer's tools (Claude disconnected the server) and the call answers "No such tool available"`,
    keptTools ? offAnswer.includes("The computer is off for this Bot.") && !/No such tool available|denied/i.test(offAnswer) : /No such tool available: mcp__computer__preview_status/.test(offAnswer),
    { offered: stubToolsFirst.status ?? null, deferred: stubDeferred.status ?? null, answer: offAnswer.slice(0, 200) },
  );
  // The chat tells the owner why that call failed, either way (T3 keeps neither answer's text).
  const offStep = await (async () => {
    const deadline = Date.now() + 20_000;
    let text = "";
    while (Date.now() < deadline) {
      text = await stepListText();
      if (text.includes(COMPUTER_OFF_STEP)) break;
      await sleep(500);
    }
    return text;
  })();
  check(`off: the chat's step reads "${COMPUTER_OFF_STEP}" (not a failed "Checked the browser", no "No such tool")`, offStep.includes(COMPUTER_OFF_STEP) && !/No such tool|tool_use_error/i.test(offStep), offStep.slice(-400));
  const threadC = await newChat("Scout, after Off");
  await send("SCRIPT-fresh", threadC);
  check("off: the new chat's turn finishes", await turnDone(60_000, threadC));
  check("off: a new chat after Off lists no computer tools", stubTools.fresh !== undefined && stubTools.fresh.length === 0, stubTools.fresh ?? "the stub saw no turn with tools");
  const offSettings = settingsNow();
  check(
    "off: the settings no longer enable, pin or ask for the computer server (its read and act tools stay allowed while a Bot is turned off)",
    !(offSettings.enabledMcpjsonServers ?? []).includes("computer") &&
      !(offSettings.allowedMcpServers ?? []).some((entry) => entry.serverName === "computer") &&
      !JSON.stringify(offSettings.permissions?.ask ?? []).includes("mcp__computer__") &&
      !(offSettings.permissions?.allow ?? []).includes("mcp__computer__preview_confirm") &&
      (offSettings.permissions?.allow ?? []).includes("mcp__computer__preview_status") &&
      !JSON.stringify(offSettings).includes("computer/mcp.mjs"),
    { enabled: offSettings.enabledMcpjsonServers, allowed: offSettings.allowedMcpServers, allow: (offSettings.permissions?.allow ?? []).filter((rule) => rule.startsWith("mcp__computer")) },
  );
  check("off: the denies on <state>/computer stay", (offSettings.permissions?.deny ?? []).some((rule) => rule.includes(path.join(scratch, "computer"))));
  check("off: the Bot folder's .mcp.json has no computer server", mcpJson().mcpServers?.computer === undefined, Object.keys(mcpJson().mcpServers ?? {}));
  check("off: the socket is gone", !fs.existsSync(path.join(scratch, "computer", slug, "host.sock")));
  check("chat page: no page errors", chat.consoleErrors.length === 0, chat.consoleErrors);
  check("computer page: no page errors", page.consoleErrors.length === 0, page.consoleErrors);
  await page.close();
  await chat.close();
  say(`stub model requests: ${requests}; fixture hits: ${fixtureHits.length}`);
  check("setup: the launcher's provider pickup never rewrote the instance under the turns (a rewrite ends every turn under way)", pickupRewrites().length === 0, pickupRewrites());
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
  else {
    // Some of the state is read-only (the copied sandbox tools, Claude's own files): `chmod -R u+w` first.
    try {
      execFileSync("chmod", ["-R", "u+w", scratch], { stdio: "ignore" });
    } catch {
      // whatever it could not change, rmSync reports
    }
    let removeError: unknown = null;
    try {
      removeState(scratch);
    } catch (error) {
      removeError = error;
    }
    if (removeError !== null || fs.existsSync(scratch)) check("cleanup: the scratch state is removed", false, String(removeError ?? scratch));
  }
}
const seconds = Math.round((Date.now() - startedAt) / 1000);
say(failures === 0 ? `computer e2e: all ${results.length} checks passed in ${seconds} s` : `computer e2e: ${failures} of ${results.length} failed (${seconds} s)`);
if (out) {
  fs.writeFileSync(path.join(out, "computer-e2e.log"), `${logLines.join("\n")}\n`);
  fs.writeFileSync(path.join(out, "computer-e2e.json"), `${JSON.stringify({ seconds, failures, results }, null, 2)}\n`);
}
process.exit(failures === 0 ? 0 : 1);
