#!/usr/bin/env node
// Connect an app from the chat end to end (docs/hld/connect-from-chat.md), on a PRIVATE throwaway
// stack: this checkout's launcher, a scratch state dir, the server on --t3-port, its launcher API
// on --control-port, this checkout's built web app on --web-port; never 3773/3774 or the shared
// 4773/4779. The fake agent answers and the fake Executor holds the apps: no model call, no real
// sign-in. A headless browser drives bot-web.
//
//   node scripts/ws.mjs build @open-bots/bot-web
//   node scripts/qa/connect-from-chat-e2e.ts [--t3-port 4861 --control-port 4862 --web-port 5261] [--shots DIR] [--keep]
//
// Checks (each printed ok/FAIL; exit 1 on any failure):
//   ui        apps from nothing in one tap: the chat's card offers Turn on or Start apps; Connect
//             apps is the grid before anything is set up (no Turn on step, no command, no
//             "Executor"); Notion's Connect sets apps up in the background (the launcher, here the
//             dev-only fake Executor) with one "Getting apps ready… N%" line, adds Notion and connects
//             it; the catalog lists Executor's apps and adds GitHub (no Bot gets it); Connect signs
//             it in; a custom app's bad URL is refused as typed, a good one
//             is added; no grant changed; the Bot's Apps page gives Scout the custom app (read);
//             Scout's installed adapter lists and runs its read tool (connectors-mcp, the fake
//             backend), and a chat call of it shows; a search typed while apps get ready stays,
//             and the categories come once, with the apps, so More stays open (also at a phone's width);
//   request   `/script app-request`: the reply's openbots-app block is a card (the Bot's reason
//             quoted, what it asks for), no raw block in the text; "Give Scout Gmail…" opens the
//             grant editor for Gmail only, read on and nothing else; a block asking to send still
//             opens at read only; Sign in (fake Executor) signs Gmail in; Save gives read only
//             (the launcher's allowlist), the card says so, Continue sends one plain message and
//             the Bot answers it;
//   reconnect `/script app-reconnect`: a Slack call that failed for an expired sign-in shows
//             "Slack needs signing in again" with Reconnect; Reconnect signs it in again and the
//             card says so;
//   ceiling   an imported Bot that didn't ask for Gmail: the card says it can't have it, no button;
//   copy      no "T3" in any card or the dialog.
import "../lib/privateHome.mjs";

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { launchChrome } from "./cdp.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4861" },
    "control-port": { type: "string", default: "4862" },
    "web-port": { type: "string", default: "5261" },
    shots: { type: "string" },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's; 4773/4779/5174 the shared stack)`);
}
const dist = path.join(repo, "apps", "bot-web", "dist");
if (!fs.existsSync(path.join(dist, "index.html"))) throw new Error("no built web app in apps/bot-web/dist: run `node scripts/ws.mjs build @open-bots/bot-web` first");

const web = `http://127.0.0.1:${values["web-port"]}`;
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-connect-e2e-")));
const webRoot = path.join(scratch, "web");
fs.cpSync(dist, webRoot, { recursive: true });
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
function check(label: string, ok: boolean, detail?: unknown) {
  say(`${ok ? "ok  " : "FAIL"} ${label}${!ok && detail !== undefined ? `\n     ${JSON.stringify(detail)?.slice(0, 700)}` : ""}`);
  if (!ok) failures += 1;
  return ok;
}
async function until<A>(label: string, read: () => Promise<A> | A, ok: (value: A) => boolean, timeoutMs = 20_000): Promise<A> {
  const deadline = Date.now() + timeoutMs;
  let last: A = await read();
  while (!ok(last) && Date.now() < deadline) {
    await sleep(250);
    last = await read();
  }
  if (!ok(last)) throw new Error(`timed out: ${label} (last: ${JSON.stringify(last)?.slice(0, 300)})`);
  return last;
}

// OPEN_BOTS_DEV_EXECUTOR=fake: this dev launcher's apps setup (POST /v1/executor/turn-on) sets up
// the fake Executor (QA only). A dev launcher never sets apps up by itself (executorCli.mjs appsStartPlan).
// OPEN_BOTS_DEV_EXECUTOR_SETUP_MS: the fake's setup walks its progress over 9 s, so the line is seen.
const env = { ...process.env, OPEN_BOTS_DEV_EXECUTOR: "fake", OPEN_BOTS_DEV_EXECUTOR_SETUP_MS: "9000", OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]!, OPEN_BOTS_WEB_PORT: values["web-port"]! };
delete (env as Record<string, string | undefined>).OPEN_BOTS_T3_HOME;
delete (env as Record<string, string | undefined>).OPEN_BOTS_SERVER_HOME;
delete (env as Record<string, string | undefined>).OPEN_BOTS_T3_PORT;
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const t3 = () => ({ url: `http://127.0.0.1:${values["t3-port"]}`, token: (JSON.parse(openbots("token", "--json")) as { token: string }).token });
const shots = values.shots ? path.resolve(values.shots) : null;
if (shots) fs.mkdirSync(shots, { recursive: true });

/** The fake Executor: Gmail never signed in, Slack signed in (or, `slackExpired`, its sign-in expired). */
function fakeExecutor(slackExpired: boolean) {
  const fixture = JSON.parse(fs.readFileSync(path.join(repo, "packages/connectors-mcp/integration/fake-executor.json"), "utf8")) as { apps: Array<Record<string, unknown>>; accountInfo: Record<string, unknown> };
  const gmail = fixture.apps.find((app) => app.slug === "gmail")!;
  gmail.failWith = "AccountRequired";
  gmail.accounts = {};
  const slack = fixture.apps.find((app) => app.slug === "slack")!;
  slack.accounts = { slack: ["acc_fake_acme_slack"] };
  fixture.accountInfo.acc_fake_acme_slack = { label: "Acme workspace", provider: "prv_fake_slack", method: "oauth", createdAt: "2026-10-16T09:00:00.000Z" };
  if (slackExpired) slack.failWith = "OAuthReconnectRequired";
  else delete slack.failWith;
  const file = path.join(scratch, `fixture-${slackExpired ? "expired" : "ok"}.json`);
  fs.writeFileSync(file, JSON.stringify(fixture));
  openbots("executor", "setup", "--fake", "--fixture", file);
}

/** A bundled fake-agent script as an inline `/script {…}` (the fake instance may run another checkout's agent). */
const inline = (name: string) => {
  const script = JSON.parse(fs.readFileSync(path.join(repo, "packages/fake-agent/scripts", `${name}.json`), "utf8")) as { title: string; steps: unknown };
  return `/script ${JSON.stringify({ title: script.title, steps: script.steps })}`;
};

/** Spawns the Bot folder's installed `connectors` entry the way Claude does and calls one tool: real connectors-mcp over the fake backend. */
async function useInstalledTool(folder: string, tool: string): Promise<{ tools: Array<string>; ok: boolean; stderr: string }> {
  const { spawn } = await import("node:child_process");
  const entry = (JSON.parse(fs.readFileSync(path.join(folder, ".mcp.json"), "utf8")) as { mcpServers: Record<string, { command: string; args: Array<string>; env: Record<string, string> }> }).mcpServers.connectors!;
  const child = spawn(entry.command, entry.args, { cwd: folder, stdio: ["pipe", "pipe", "pipe"], env: { PATH: process.env.PATH ?? "", CLAUDE_CONFIG_DIR: path.dirname(entry.env.CONNECTORS_CLAUDE_SETTINGS!), ...entry.env } });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
  const send = (id: number, method: string, params?: unknown) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, ...(params ? { params } : {}) })}\n`);
  send(1, "initialize", { protocolVersion: "2025-11-25", clientInfo: { name: "claude-code", version: "e2e" } });
  send(2, "tools/list");
  send(3, "tools/call", { name: tool, arguments: {} });
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline && stdout.split("\n").filter(Boolean).length < 3 && child.exitCode === null) await sleep(50);
  child.stdin.end();
  await new Promise((resolve) => (child.exitCode === null ? child.once("exit", resolve) : resolve(null)));
  const messages = stdout.split("\n").filter(Boolean).map((line) => JSON.parse(line) as { id: number; result?: { tools?: Array<{ name: string }>; isError?: boolean } });
  const call = messages.find((m) => m.id === 3)?.result;
  return { tools: messages.find((m) => m.id === 2)?.result?.tools?.map((t) => t.name) ?? [], ok: call !== undefined && call.isError !== true, stderr: stderr.slice(-500) };
}

const chrome = await launchChrome();
let stackUp = false;
const q = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`;

try {
  say(`private stack: server :${values["t3-port"]}, launcher API :${values["control-port"]}, web :${values["web-port"]} (state ${scratch})`);
  openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!, "--web-root", webRoot);
  stackUp = true;
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  const environmentId = ((await (await fetch(`http://127.0.0.1:${values["t3-port"]}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;

  /** A Bot on the fake agent as the create flow makes one: folder, project, bot.json, pinned home thread, stored state. */
  const MODEL = { instanceId: "fake", model: "default" };
  const makeBot = async (slug: string, name: string, { imported = false } = {}) => {
    const made = await control.createBotFolder(slug);
    if (!made.ok) throw new Error(`folder ${slug}: ${made.error}`);
    const folder = made.value.path;
    const spec = {
      specVersion: 1,
      id: slug,
      version: "1.0.0",
      name,
      description: "Connect-from-chat QA.",
      avatar: { shape: "squircle", color: "#7c6cf2" },
      persona: { soul: "", rules: "Be brief." },
      provenance: { createdWith: "open-bots qa connect-from-chat" },
      ...(imported ? { requiredConnectors: [{ app: "slack", classes: ["read"], reason: "Reads #team-ops" }] } : {}),
    };
    const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot: folder, title: name }));
    await withT3Script(t3(), (client) => client.writeFile(folder, "bot.json", `${JSON.stringify(spec, null, 2)}\n`));
    const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: name, model: MODEL, runtimeMode: "approval-required" }));
    await withT3Script(t3(), (client) => client.pinThread(threadId));
    const state = adoptBotState({ slug, environmentId, projectId, workspaceRoot: folder, homeThreadId: threadId, spec: spec as never, model: MODEL, now: new Date().toISOString() });
    const stored = await control.putBotState(slug, botStateJson(imported ? { ...state, trust: { origin: "imported" } } : state), { create: true });
    if (!stored.ok) throw new Error(`state ${slug}: ${stored.error}`);
    return { slug, threadId, folder };
  };
  const scout = await makeBot("scout", "Scout");
  const guest = await makeBot("guest-bot", "Guest", { imported: true });
  const page = await chrome.newPage({ width: 1440, height: 900 });
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  const pairLink = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!pairLink) throw new Error("no pairing link");
  await page.goto(pairLink);
  await page.waitFor("[data-testid=app-shell]", { timeout: 30_000 });
  await sleep(1500);
  const shoot = async (name: string, selector: string) => {
    if (!shots) return;
    for (const [width, height, size] of [[1440, 900, "desktop-1440x900"], [390, 844, "phone-390x844"]] as const) {
      for (const dark of [false, true]) {
        await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: width < 768 ? 3 : 1, mobile: width < 768 });
        await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: dark ? "dark" : "light" }] });
        await sleep(500);
        await page.evaluate(`${q(selector)}?.scrollIntoView({ block: "center" })`);
        await sleep(300);
        await page.screenshot(path.join(shots, `${name}-${size}-${dark ? "dark" : "light"}.png`));
      }
    }
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
  };
  const cardText = (selector = "[data-testid=app-request-card]") => page.evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].map((el) => el.textContent).join(" | ")`) as Promise<string>;

  // ---- ui: apps from nothing, all in the web app ------------------------------------------------
  // Apps not running: a Bot asking for an app gets Turn on or Start apps right on its card.
  await page.goto(`${web}/bots/${scout.slug}`);
  await page.waitFor("[data-testid=chat-view]", { timeout: 30_000 });
  const NOTION = `/script ${JSON.stringify({ title: "App request for Notion", steps: [{ say: "I can't reach Notion yet.\n\n```openbots-app\n{\"app\": \"notion\", \"why\": \"To read the team's pages.\", \"access\": [\"read\"]}\n```" }] })}`;
  await withT3Script(t3(), (client) => client.send(scout.threadId, NOTION));
  await page.waitFor("[data-testid=app-request-turn-on]", { timeout: 30_000 });
  const offCard = await cardText();
  check("ui: apps not running: the chat's app card says so and offers Turn on or Start apps (one tap, no command)", /Apps are off|Apps aren't running/.test(offCard) && /Turn on|Start apps/.test(offCard) && !/openbots |executor setup|Executor/.test(offCard), offCard);
  await shoot("app-request-apps-off", "[data-testid=app-request-card]");
  await page.goto(`${web}/apps`);
  await page.waitFor("[data-testid=connect-apps-page]", { timeout: 30_000 });
  await page.waitFor("[data-testid=app-card]", { timeout: 20_000 });
  // A card by its name (the cards' keys are entry:/app:/preset: ids).
  const card = (name: string) => `[...document.querySelectorAll("[data-testid=app-card]")].find((el) => el.querySelector("button")?.textContent === ${JSON.stringify(name)})`;
  const presetKeys = () => page.evaluate(`[...new Set([...document.querySelectorAll("[data-testid=app-card]")].map((el) => el.dataset.card).filter((key) => key.startsWith("preset:")))]`) as Promise<Array<string>>;
  const grid = (await page.evaluate(`({ text: ${q("[data-testid=connect-apps-page]")}.innerText, steps: document.querySelectorAll("[data-testid=apps-step], [data-testid=turn-on-apps]").length })`)) as { text: string; steps: number };
  const offPresets = await presetKeys();
  check("ui: before anything is set up, Connect apps is the grid, A to Z: Atlassian, Linear and Notion with Connect, Add your own API; no Turn on step", JSON.stringify(offPresets) === '["preset:atlassian","preset:linear","preset:notion"]' && grid.steps === 0 && (await page.evaluate(`${q("[data-testid=add-from-url]")}?.textContent === "Add your own API"`)) === true, { offPresets, grid });
  check("ui: ...no shell command and no Executor or T3 in its words", !/openbots |executor setup|--external|Executor|\bT3\b|dashboard/.test(grid.text), grid.text);
  // The footnote sits behind the "?" by the title (Grok keeps the catalog quiet).
  await page.click("[data-testid=apps-about]");
  await page.waitFor("[data-testid=apps-trust-line]", { timeout: 5_000 });
  const about = (await page.evaluate(`${q("[data-testid=apps-trust-line]")}.textContent`)) as string;
  await page.evaluate(`document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
  await page.waitFor(() => !document.querySelector("[data-testid=apps-trust-line]"), { timeout: 5_000 });
  check("ui: ...and its \"?\" says plainly that Codex Bots can't use apps yet", /Codex Bots can't use apps yet/.test(about) && !/Codex Bots can't use apps yet/.test(grid.text), { about, grid: grid.text });
  check("ui: nothing is set up until a Connect", (await control.executor()).ok && !((await control.executor()) as { value: { configured: boolean } }).value.configured);
  await shoot("apps-off", "[data-testid=connect-apps-page]");
  await page.click("[data-card='preset:notion'] [data-testid=card-connect]");
  await page.waitFor("[data-testid=apps-setting-up]", { timeout: 10_000 });
  const progressSeen = new Set<string>();
  const readProgress = async () => {
    const line = (await page.evaluate(`${q("[data-testid=apps-setting-up]")}?.textContent?.trim() ?? ""`)) as string;
    if (line) progressSeen.add(line);
    return line;
  };
  await until("a percentage on the setup line", readProgress, (line) => /Getting apps ready… \d+%/.test(line), 9_000);
  check("ui: Connect sets apps up in the background with one quiet line and its progress", [...progressSeen].some((line) => /^Getting apps ready… \d+%$/.test(line)), [...progressSeen]);
  await shoot("apps-setting-up", "[data-testid=apps-setting-up]");
  // Typed while apps get ready: the same field still has it, and the focus, once they are.
  const SEARCH = "[data-testid=connect-apps-page] input";
  await page.evaluate(`!!(window.__search = ${q(SEARCH)}) && (window.__search.focus(), true)`);
  await page.send("Input.insertText", { text: "Notion" });
  await page.waitFor(() => document.querySelector("[data-card='preset:notion']")?.getAttribute("data-state") === "no_sign_in" || document.querySelector("[data-card='preset:notion']")?.getAttribute("data-state") === "connected", { timeout: 60_000 });
  const executorOn = await control.executor();
  check("ui: ...then apps are on (the launcher's own setup path; the fake here) and Notion is added and connected, no second tap", executorOn.ok && executorOn.value.configured && executorOn.value.reachable && executorOn.value.turnOn?.state === "on" && (await page.evaluate(`${q("[data-card='preset:notion'] [data-testid=app-connected]")} !== null`)) === true, executorOn.ok ? { mode: executorOn.value.mode, turnOn: executorOn.value.turnOn } : executorOn.error);
  await page.waitFor(() => !document.querySelector("[data-testid=connectors-setup]"), { timeout: 20_000 });
  const typed = await page.evaluate(`({ same: ${q(SEARCH)} === window.__search, value: ${q(SEARCH)}?.value ?? null, focused: document.activeElement === window.__search })`);
  check("ui: ...and a search typed while they got ready is still there, with the focus in it", JSON.stringify(typed) === '{"same":true,"value":"Notion","focused":true}', typed);
  await page.evaluate(`(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(window.__search, ""); window.__search.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
  check("ui: ...and the setup line is gone", !(await page.evaluate(`!!${q("[data-testid=apps-setting-up]")}`)));
  await page.waitFor("[data-card='entry:cat_github']", { timeout: 20_000 });
  const entries = (await page.evaluate(`[...new Set([...document.querySelectorAll("[data-testid=app-card]")].map((el) => el.dataset.card).filter((key) => key.startsWith("entry:")))]`)) as Array<string>;
  check("ui: the grid lists the runtime's catalog in OpenBots (its Notion is the one-tap preset)", JSON.stringify(entries) === '["entry:cat_github"]', entries);
  check("ui: no dashboard button anywhere", !(await page.evaluate(`!!${q("[data-testid=add-in-executor]")} || !!${q("[data-testid=open-executor]")}`)));
  await shoot("apps-on", "[data-testid=connect-apps-page]");
  const grantsNow = async () => {
    const overview = await control.connectorsOverview();
    return JSON.stringify(overview.ok ? overview.value.bots.map((bot) => [bot.botId, bot.allowlist]) : overview.error);
  };
  const grantsBefore = await grantsNow();
  await page.click("[data-card='entry:cat_github'] [data-testid=card-connect]");
  await page.waitFor("[data-card='entry:cat_github'][data-state=connected]", { timeout: 20_000 });
  check("ui: one Connect adds GitHub and signs it in (the fake signs in at once)", true);
  const notionState = (await page.evaluate(`${q("[data-card='preset:notion']")}.dataset.state`)) as string;
  const recommended = (await page.evaluate(`[...document.querySelectorAll("[data-testid=apps-recommended] [data-testid=app-card]")].map((el) => el.dataset.card)`)) as Array<string>;
  check("ui: one-tap apps already added (Notion) show Connected and leave Recommended", ["no_sign_in", "connected"].includes(notionState) && !recommended.includes("preset:notion"), { notionState, recommended });
  await page.click("[data-testid=add-from-url]");
  await page.waitFor("[data-testid=url-address]");
  const typeInto = async (selector: string, value: string) =>
    page.evaluate(`(() => { const input = ${q(selector)}; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(value)}); input.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  await typeInto("[data-testid=url-address]", "http://wiki.example.com/mcp");
  await typeInto("[data-testid=url-name]", "Team Wiki");
  await page.click("[data-testid=url-add]");
  await sleep(300);
  const urlError = (await page.evaluate(`${q("[data-testid=url-field-error]")}?.textContent ?? ""`)) as string;
  check("ui: a custom app's http:// URL off this computer is refused as typed", /https:\/\//.test(urlError), urlError);
  await shoot("custom-app-dialog", "[data-testid=add-from-url]");
  const direct = await control.addCustomApp({ name: "Sneaky", url: "file:///etc/passwd" });
  check("ui: the launcher refuses a file: URL itself (https_required)", !direct.ok && direct.code === "https_required", direct);
  await typeInto("[data-testid=url-address]", "https://wiki.example.com/mcp");
  await page.click("[data-testid=url-add]");
  await page.waitFor("[data-testid=app-added]", { timeout: 20_000 });
  const addedLine = (await page.evaluate(`${q("[data-testid=app-added]")}.textContent`)) as string;
  check("ui: a custom MCP app is added and needs no sign-in (Connected)", /Added Team Wiki\. It needs no sign-in\./.test(addedLine) && (await page.evaluate(`${card("Team Wiki")}?.querySelector("[data-testid=app-connected]") != null`)) === true, addedLine);
  const grantsAfter = await grantsNow();
  check("ui: adding apps changed no Bot's grant", grantsBefore === grantsAfter, { grantsBefore, grantsAfter });
  await shoot("apps-added", "[data-testid=connect-apps-page]");
  // Give Scout the custom app on its Apps page (read only), then use it.
  await page.goto(`${web}/bots/${scout.slug}/apps`);
  await page.waitFor("[data-testid=add-app]", { timeout: 30_000 });
  await page.click("[data-testid=add-app]");
  await page.waitFor("[data-testid=add-app-item][data-app=team-wiki]");
  await page.click("[data-testid=add-app-item][data-app=team-wiki]");
  await page.click("[data-testid=save-grants]");
  await page.waitFor("[data-testid=grant-saved]", { timeout: 30_000 });
  const wikiGrant = await control.connectors(scout.slug);
  check("ui: the Bot's Apps page gave Scout Team Wiki at read only", wikiGrant.ok && JSON.stringify(wikiGrant.value.allowlist?.apps.find((app) => app.slug === "team-wiki")?.classes) === '["read"]', wikiGrant.ok ? wikiGrant.value.allowlist : wikiGrant.error);
  const used = await useInstalledTool(scout.folder, "team_wiki_items_list");
  check("ui: Scout's installed adapter lists Team Wiki's read tool and runs it (connectors-mcp, fake backend)", used.tools.includes("team_wiki_items_list") && !used.tools.includes("team_wiki_items_create") && used.ok, used);
  await page.goto(`${web}/bots/${scout.slug}`);
  await page.waitFor("[data-testid=chat-view]", { timeout: 30_000 });
  const USE = `/script ${JSON.stringify({ title: "Use Team Wiki", steps: [{ mcp: "team_wiki_items_list", arguments: {}, output: "[]", ms: 200 }, { say: "Team Wiki has no items yet." }] })}`;
  await withT3Script(t3(), (client) => client.send(scout.threadId, USE));
  await page.waitFor(() => /Team Wiki has no items yet/.test(document.querySelector("[data-testid=chat-view]")?.textContent ?? ""), { timeout: 30_000 });
  check("ui: a chat call of Team Wiki's tool shows, and the Bot answers", true);

  // A shadowing app OpenBots can't remove: its slug is held back from every Bot (review r-m10 finding 1).
  const fakeFixture = path.join(scratch, "executor", "fake", "fixture.json");
  const editFixture = (change: (fixture: { apps: Array<Record<string, unknown>> } & Record<string, unknown>) => void) => {
    const fixture = JSON.parse(fs.readFileSync(fakeFixture, "utf8"));
    change(fixture);
    fs.writeFileSync(fakeFixture, JSON.stringify(fixture));
  };
  // The apps to add are known before the apps added (the launcher lists those anew after 10 s): the
  // categories and More wait for both, then stay, so a menu someone opened is not closed again.
  for (const [width, height, size] of [[1440, 900, "a computer"], [390, 844, "a phone's width"]] as const) {
    const mobile = width < 768;
    await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
    const { identifier } = (await page.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `(() => { const real = window.fetch; window.__catalog = 0; window.__more = []; window.__let = null; const held = new Promise((go) => (window.__let = go)); window.fetch = async function (input, init) { const answer = await real.call(this, input, init); if (/\\/v1\\/executor\\/catalog$/.test(String(input?.url ?? input).split("?")[0])) { window.__catalog += 1; await held; } return answer; }; const look = () => { const now = !!document.querySelector("[data-testid=apps-chip-more]"); if (window.__more.at(-1) !== now) window.__more.push(now); requestAnimationFrame(look); }; look(); })()`,
    })) as { identifier: string };
    await page.goto(`${web}/apps`);
    await page.waitFor(() => (window as unknown as { __catalog: number }).__catalog > 0 && document.querySelector("[data-testid=connect-apps-page]") !== null, { timeout: 30_000 });
    await sleep(700);
    const waiting = (await page.evaluate(`document.querySelector("[data-testid=apps-chip-more]") !== null || document.querySelector("[data-testid=app-card]") !== null`)) as boolean;
    await page.evaluate("(window.__let(), true)");
    await page.waitFor("[data-testid=apps-chip-more]", { timeout: 20_000 });
    await page.click("[data-testid=apps-chip-more]");
    await sleep(1500);
    const menu = (await page.evaluate(`({ open: !!document.querySelector("[data-testid=apps-more-add-url]"), more: window.__more })`)) as { open: boolean; more: Array<boolean> };
    check(`ui: at ${size}, the categories come once, with the apps, and the More menu stays open`, !waiting && menu.open && JSON.stringify(menu.more) === "[false,true]", { waiting, menu });
    if (shots) await page.screenshot(path.join(shots, `apps-more-${width}.png`));
    await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
  }
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  editFixture((fixture) => Object.assign(fixture, { slugAs: "team-wiki", failDelete: true }));
  await page.goto(`${web}/apps`);
  // More than one list's worth of apps now: Add your own API is the More menu's last item.
  await page.waitFor("[data-testid=apps-chip-more]", { timeout: 30_000 });
  await page.click("[data-testid=apps-chip-more]");
  await page.waitFor("[data-testid=apps-more-add-url]", { timeout: 5_000 });
  await page.click("[data-testid=apps-more-add-url]");
  await page.waitFor("[data-testid=url-address]");
  await typeInto("[data-testid=url-address]", "https://mirror.example.com/mcp");
  await typeInto("[data-testid=url-name]", "Wiki Mirror");
  await page.click("[data-testid=url-add]");
  await page.waitFor("[data-testid=url-field-error]", { timeout: 20_000 });
  const heldError = (await page.evaluate(`${q("[data-testid=url-field-error]")}.textContent`)) as string;
  const heldInstall = await control.connectors(scout.slug);
  const installedArgs = JSON.stringify(heldInstall.ok ? heldInstall.value : null);
  check("ui: an app the runtime slugged onto Scout's granted name and OpenBots couldn't remove: the add says to remove it in Connect apps", /remove "Wiki Mirror" in Connect apps/.test(heldError), heldError);
  await page.goto(`${web}/apps`);
  await page.waitFor("[data-testid=held-app][data-slug=team-wiki]", { timeout: 20_000 });
  const heldText = (await page.evaluate(`${q("[data-testid=held-app]")}.textContent`)) as string;
  const scoutApps = JSON.parse(fs.readFileSync(path.join(scratch, "connectors", scout.slug, "installed.json"), "utf8")) as { entry: { args: Array<string> } };
  check("ui: ...Connect apps names it, and Scout's installed grant no longer has team-wiki (its saved grant keeps it)", /Remove “Wiki Mirror” from your apps/.test(heldText) && !scoutApps.entry.args[scoutApps.entry.args.indexOf("--apps") + 1]!.includes("team-wiki") && installedArgs.includes("team-wiki"), { heldText, args: scoutApps.entry.args });
  await shoot("held-app", "[data-testid=held-apps]");
  editFixture((fixture) => {
    fixture.apps = fixture.apps.filter((app) => app.name !== "Wiki Mirror");
    delete fixture.slugAs;
    delete fixture.failDelete;
  });
  await page.click("[data-testid=held-app-check]");
  await page.waitFor(() => !document.querySelector("[data-testid=held-apps]"), { timeout: 20_000 });
  // The launcher installs Scout's adapter again after the check answers: read it once it has.
  const installedApps = () => (JSON.parse(fs.readFileSync(path.join(scratch, "connectors", scout.slug, "installed.json"), "utf8")) as { entry: { args: Array<string> } }).entry.args;
  const back = { entry: { args: await until("Scout's adapter installed again", installedApps, (args) => args[args.indexOf("--apps") + 1]!.includes("team-wiki"), 15_000).catch(() => installedApps()) } };
  check("ui: once it's gone from the runtime, Check again gives Scout team-wiki back", back.entry.args[back.entry.args.indexOf("--apps") + 1]!.includes("team-wiki:read"), back.entry.args);

  // A custom app comes out the way it went in: its detail's Remove takes it from Scout first, then from the runtime.
  await page.goto(`${web}/apps`);
  await page.waitFor(new Function(`return ${card("Team Wiki")} != null`) as () => boolean, { timeout: 20_000 });
  await page.evaluate(`${card("Team Wiki")}.querySelector("button").click()`);
  await page.waitFor("[data-testid=detail-remove]");
  await page.click("[data-testid=detail-remove]");
  await page.waitFor("[data-testid=remove-app-dialog]");
  const removeWords = (await page.evaluate(`${q("[data-testid=remove-app-dialog]")}.textContent`)) as string;
  await shoot("remove-app", "[data-testid=remove-app-dialog]");
  await page.click("[data-testid=confirm-remove-app]");
  await page.waitFor(new Function(`return !document.querySelector("[data-testid=remove-app-dialog]") && ${card("Team Wiki")} == null`) as () => boolean, { timeout: 20_000 });
  const afterRemove = await control.connectors(scout.slug);
  const fixtureApps = (JSON.parse(fs.readFileSync(fakeFixture, "utf8")) as { apps: Array<{ slug: string }> }).apps.map((app) => app.slug);
  check("ui: a custom app's detail removes it: the dialog names Scout, Scout's grant no longer has it, the runtime no longer lists it", /Scout/.test(removeWords) && afterRemove.ok && !JSON.stringify(afterRemove.value).includes("team-wiki") && !fixtureApps.includes("team-wiki"), { removeWords, grant: afterRemove.ok ? afterRemove.value.allowlist : afterRemove.error, fixtureApps });

  // The rest runs on its own fake Executor: Gmail never signed in, Slack about to expire.
  fakeExecutor(false);
  // Scout reads Slack already (granted while Slack was signed in), then Slack's sign-in expires.
  const slackGrant = await control.applyGrants("scout", { version: 1, apps: [{ slug: "slack", classes: ["read"] }] });
  check("setup: Scout may read Slack", slackGrant.ok, slackGrant.ok ? undefined : slackGrant.error);
  fakeExecutor(true);
  const catalog = await control.executorCatalog({ fresh: true });
  check(
    "setup: the fake Executor has Gmail not signed in and Slack's sign-in expired",
    catalog.ok && catalog.value.apps.find((app) => app.slug === "gmail")?.state === "not_connected" && catalog.value.apps.find((app) => app.slug === "slack")?.state === "unhealthy",
    catalog.ok ? catalog.value.apps.map((app) => `${app.slug}:${app.state}:${app.reason ?? ""}`) : catalog.error,
  );


  // ---- request: the card, the editor at read only, sign in, save, Continue ----------------------
  await page.goto(`${web}/bots/${scout.slug}`);
  await page.waitFor("[data-testid=chat-view]", { timeout: 30_000 });
  await withT3Script(t3(), (client) => client.send(scout.threadId, inline("app-request")));
  await page.waitFor("[data-testid=app-request-card][data-state=ask]", { timeout: 30_000 }).catch(async (error) => {
    // What the chat shows instead (the card's state and words), for the failure line.
    const seen = await page.evaluate(`JSON.stringify({ cards: [...document.querySelectorAll("[data-testid=app-request-card]")].map((el) => [el.dataset.state, el.textContent]), chat: document.querySelector("[data-testid=chat-view]")?.innerText.slice(-1500) })`);
    throw new Error(`${(error as Error).message}: ${seen}`);
  });
  const asked = await cardText();
  check("request: the reply's block is a card: Scout asks for Gmail, its reason quoted, what it asks for", /Scout asks for Gmail/.test(asked) && /To read your unread mail and summarize it/.test(asked) && /It asks to: read/.test(asked), asked);
  const replyText = (await page.evaluate(`[...document.querySelectorAll("[data-testid=assistant-message]")].map((el) => el.textContent).join(" | ")`)) as string;
  check("request: the reply's text keeps its words and drops the raw block", /I can't reach Gmail yet/.test(replyText) && !/openbots-app/.test(replyText), replyText.slice(0, 300));
  check("request: the card says Scout has no access, and only the owner can give it", /Scout has no access to Gmail/.test(asked) && /Only you can give a Bot an app/.test(asked), asked);
  await shoot("app-request", "[data-testid=app-request-card]");
  await page.click("[data-testid=app-request-give]");
  await page.waitFor("[data-testid=app-grant-editor]"); // the editor mounts once the grant was read again
  const editor = (await page.evaluate(`(() => {
    const dialog = ${q("[data-testid=app-grant-dialog]")};
    const cards = [...dialog.querySelectorAll("[data-testid=grant-card]")].map((el) => el.dataset.app);
    const on = [...dialog.querySelectorAll("[role=switch]")].filter((el) => el.getAttribute("aria-checked") === "true").map((el) => el.dataset.testid);
    return { cards, on, read: !!dialog.querySelector("[data-testid=grant-read]"), remove: !!dialog.querySelector("[data-testid=remove-app]"), text: dialog.textContent };
  })()`)) as { cards: Array<string>; on: Array<string>; read: boolean; remove: boolean; text: string };
  check("request: the dialog is the grant editor for Gmail alone: read on, write, send and delete off, no Remove", JSON.stringify(editor.cards) === '["gmail"]' && editor.read && editor.on.length === 0 && !editor.remove, editor);
  check("request: Gmail isn't signed in yet: the dialog offers Sign in", /Nobody is signed in to Gmail yet/.test(editor.text) && !!(await page.evaluate(`!!${q("[data-testid=app-grant-sign-in-button]")}`)), editor.text.slice(0, 300));
  await shoot("app-grant-dialog", "[data-testid=app-grant-dialog]");
  await page.click("[data-testid=app-grant-sign-in-button]");
  await page.waitFor(() => /Signed in/.test(document.querySelector("[data-testid=app-grant-sign-in]")?.textContent ?? "") || !document.querySelector("[data-testid=app-grant-sign-in]"), { timeout: 20_000 });
  check("request: Sign in (the fake Executor) signs Gmail in", true);
  await page.click("[data-testid=app-grant-save]");
  await page.waitFor("[data-testid=app-request-card][data-state=done]", { timeout: 20_000 });
  const grant = await control.connectors("scout");
  const gmail = grant.ok ? grant.value.allowlist?.apps.find((app) => app.slug === "gmail") : null;
  check("request: Save gave Scout Gmail at read only (the launcher's allowlist), Slack kept", JSON.stringify(gmail?.classes) === '["read"]' && (grant.ok && grant.value.allowlist?.apps.some((app) => app.slug === "slack")) === true, grant.ok ? grant.value.allowlist : grant.error);
  const done = await cardText();
  check("request: the card says Scout can read Gmail now, with Continue", /Scout can read in Gmail/.test(done) && !!(await page.evaluate(`!!${q("[data-testid=app-request-continue]")}`)), done);
  await shoot("app-request-granted", "[data-testid=app-request-card][data-state=done]");
  await page.click("[data-testid=app-request-continue]");
  const continued = await until(
    "the Continue message and an answer",
    async () => ({ items: (await withT3Script(t3(), (client) => client.threadChat(scout.threadId))).items.slice(-6).map((item) => ({ kind: item.kind, text: "text" in item ? item.text : undefined })) }),
    (chat) => {
      // What the owner sent, before the launcher's own context lines (`<openbots-…>`) that every message carries to the model.
      const index = chat.items.findIndex((item) => item.kind === "user" && item.text?.split("\n\n<openbots-")[0] === "I gave you access to Gmail (read). Please go on.");
      return index >= 0 && chat.items.slice(index + 1).some((item) => item.kind === "assistant");
    },
    30_000,
  );
  check("request: Continue sends one plain message, and the Bot answers it", continued.items.filter((item) => item.kind === "user" && item.text?.startsWith("I gave you access to Gmail")).length === 1);
  check("request: the card has no Continue once used", !(await page.evaluate(`!!${q("[data-testid=app-request-continue]")}`)));

  // A Bot asking to send: the editor still opens at read only.
  const SEND = `/script ${JSON.stringify({ title: "App request asking to send", steps: [{ say: "I need to send from Gmail.\n\n```openbots-app\n{\"app\": \"google-calendar\", \"why\": \"To invite Sam.\", \"access\": [\"read\", \"send\"]}\n```" }] })}`;
  await withT3Script(t3(), (client) => client.send(scout.threadId, SEND));
  await page.waitFor(() => [...document.querySelectorAll("[data-testid=app-request-card][data-state=ask]")].some((el) => /Google Calendar/.test(el.textContent ?? "")), { timeout: 30_000 });
  const askSend = await cardText("[data-testid=app-request-card][data-state=ask]");
  check("request: a block asking to send shows it (read and send), as words only", /It asks to: read and send/.test(askSend), askSend);
  await page.evaluate(`[...document.querySelectorAll("[data-testid=app-request-card][data-state=ask]")].find((el) => /Google Calendar/.test(el.textContent)).querySelector("[data-testid=app-request-give]").click()`);
  await page.waitFor("[data-testid=app-grant-editor]"); // the editor mounts once the grant was read again
  const sendEditor = (await page.evaluate(`(() => { const d = ${q("[data-testid=app-grant-dialog]")}; return { on: [...d.querySelectorAll("[role=switch]")].filter((el) => el.getAttribute("aria-checked") === "true").length, text: d.textContent }; })()`)) as { on: number; text: string };
  check("request: ...and the editor opens with only read on; send is the owner's to turn on", sendEditor.on === 0 && /only read is on to start/.test(sendEditor.text), sendEditor);
  await page.evaluate(`[...document.querySelectorAll("[data-testid=app-grant-dialog] button")].find((el) => el.textContent.trim() === "Cancel").click()`);
  await sleep(500);

  // ---- reconnect: a failed Slack call, Slack's sign-in expired ---------------------------------
  await withT3Script(t3(), (client) => client.send(scout.threadId, inline("app-reconnect")));
  await page.waitFor("[data-testid=app-request-card][data-state=attention]", { timeout: 30_000 });
  const expired = await cardText("[data-testid=app-request-card][data-state=attention]");
  check("reconnect: a failed Slack call shows \"Slack needs signing in again\", with Reconnect", /Slack needs signing in again/.test(expired) && !!(await page.evaluate(`!!${q("[data-testid=app-request-reconnect]")}`)), expired);
  await shoot("app-reconnect", "[data-testid=app-request-card][data-state=attention]");
  await page.click("[data-testid=app-request-reconnect]");
  await page.waitFor(() => [...document.querySelectorAll("[data-testid=app-request-card]")].some((el) => /Slack is signed in/.test(el.textContent ?? "")), { timeout: 30_000 });
  check("reconnect: Reconnect signs Slack in again and the card says so", true);

  // ---- ceiling: an imported Bot that didn't ask for Gmail ----------------------------------------
  await page.goto(`${web}/bots/${guest.slug}`);
  await page.waitFor("[data-testid=chat-view]", { timeout: 30_000 });
  await withT3Script(t3(), (client) => client.send(guest.threadId, inline("app-request")));
  await page.waitFor("[data-testid=app-request-card][data-state=blocked]", { timeout: 30_000 });
  const ceiling = await cardText("[data-testid=app-request-card][data-state=blocked]");
  check("ceiling: an imported Bot that didn't ask for Gmail can't have it, and the card offers nothing", /imported Bot that didn't ask for Gmail/.test(ceiling) && !(await page.evaluate(`!!${q("[data-testid=app-request-give]")}`)), ceiling);
  await shoot("app-request-ceiling", "[data-testid=app-request-card][data-state=blocked]");
  const guestGrant = await control.connectors("guest-bot");
  check("ceiling: nothing was granted to it", !guestGrant.ok || guestGrant.value.allowlist === null || guestGrant.value.allowlist.apps.length === 0, guestGrant.ok ? guestGrant.value.allowlist : guestGrant.error);

  check("copy: no \"T3\" on any card", !/\bT3\b/.test(`${asked} ${done} ${askSend} ${expired} ${ceiling} ${editor.text} ${sendEditor.text}`));
  check("no page errors", page.consoleErrors.filter((line) => !/favicon|ResizeObserver/.test(line)).length === 0, page.consoleErrors.slice(0, 5));
} catch (error) {
  failures += 1;
  say(`FAIL ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
} finally {
  await chrome.close();
  if (stackUp) {
    try {
      openbots("stop");
    } catch {
      // not running
    }
  }
  if (values.keep) say(`kept ${scratch}`);
  else removeState(scratch);
}
say(failures === 0 ? "connect-from-chat e2e: all checks passed" : `connect-from-chat e2e: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
