#!/usr/bin/env node
// "Add your own API" end to end against a REAL managed Executor (the pinned release: the cached
// archive, or OPEN_BOTS_EXECUTOR_ARCHIVE), in a headless Chrome on a PRIVATE throwaway stack, with
// a tiny OpenAPI server this script runs on loopback (a header API key, three operations). No
// model turn, nothing outside this computer.
//
//   port     Executor's dev default port held by another program: the first setup takes the next
//            free one and records it, and the launcher's start runs it there
//   off      without OPEN_BOTS_APPS_ALLOW_LOCAL the local spec is refused under its field, and
//            nothing reaches the vault
//   add      with it: name, address, key → "Found 3 tools" with their classes and where the key goes
//   catalog  the grantable catalog lists the app's tools as read, write and destructive
//   call     the vault calls the API with the key it holds (the API saw the right key)
//   secret   the key is in no file of the launcher's state outside the vault's data dir, nor its logs
//   mcp      an MCP server that wants a bearer token (through the launcher API): a wrong token is
//            refused and leaves nothing, the right one is checked by the vault and lists 2 tools;
//            Remove takes its saved token too
//   remove   the app's detail › Remove: the app, its saved key and OpenBots' record are gone
// Shots go to --shots (default ~/opne-bots-dev/scratch/custom-apps/shots).
//
//   node scripts/ws.mjs build @open-bots/bot-web
//   node scripts/qa/custom-api-real.ts [--t3-port 4931 --control-port 4932 --web-port 5331] [--shots DIR] [--keep]
import "../lib/privateHome.mjs";

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { controlPaths } from "../../apps/openbots/src/control/config.mjs";
import { readExecutorConfig } from "../../apps/openbots/src/control/executor.mjs";
import { resolveLayout } from "../../apps/openbots/src/paths.mjs";
import { launchChrome } from "./cdp.mjs";
import { removeState } from "./removeState.mjs";
import { devRoot } from "../lib/ownHome.mjs";
import { cacheDir } from "../../apps/openbots/src/compatFetch.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4931" },
    "control-port": { type: "string", default: "4932" },
    "web-port": { type: "string", default: "5331" },
    shots: { type: "string", default: path.join(devRoot(), "scratch", "custom-apps", "shots") },
    keep: { type: "boolean", default: false },
  },
});
const RESERVED = ["3773", "3774", "4773", "4779", "5174", "4399", "4312"];
for (const port of [values["web-port"]!, values["t3-port"]!, values["control-port"]!]) if (RESERVED.includes(port)) throw new Error(`port ${port} is not this run's`);
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");
const pin = JSON.parse(fs.readFileSync(path.join(repo, "executor-pin.json"), "utf8")) as { archives: Record<string, { sha256: string }> };
const cached = path.join(cacheDir(), "executor", `${pin.archives[`${process.platform}-${process.arch}`]?.sha256}.tgz`);
const shots = values.shots!;
fs.mkdirSync(shots, { recursive: true });
const web = `http://127.0.0.1:${values["web-port"]}`;
const scratchRoot = path.join(devRoot(), "scratch", "custom-apps");
fs.mkdirSync(scratchRoot, { recursive: true });
const scratchState = fs.realpathSync(fs.mkdtempSync(path.join(scratchRoot, "real-state-")));

let failures = 0;
const check = (label: string, ok: boolean, detail?: unknown) => {
  process.stdout.write(`${ok ? "ok  " : "FAIL"} ${label}${ok || detail === undefined ? "" : `\n     ${JSON.stringify(detail).slice(0, 700)}`}\n`);
  if (!ok) failures += 1;
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// ---- the API: GET /notes (read), POST /notes (write), DELETE /notes/{id} (delete), X-API-Key
const API_KEY = `tn_${"7".repeat(10)}${Date.now().toString(36)}`;
const apiSeen: Array<{ method: string; url: string; keyOk: boolean }> = [];
const api = http.createServer((req, res) => {
  const port = (api.address() as net.AddressInfo).port;
  const send = (status: number, value: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
  apiSeen.push({ method: req.method ?? "", url: req.url ?? "", keyOk: req.headers["x-api-key"] === API_KEY });
  if (req.url === "/openapi.json") {
    return send(200, {
      openapi: "3.0.3",
      info: { title: "Team Notes", version: "1.0.0" },
      servers: [{ url: `http://127.0.0.1:${port}` }],
      components: { securitySchemes: { ApiKeyAuth: { type: "apiKey", in: "header", name: "X-API-Key" } } },
      security: [{ ApiKeyAuth: [] }],
      paths: {
        "/notes": {
          get: { operationId: "listNotes", summary: "List notes", tags: ["notes"], responses: { 200: { description: "ok" } } },
          post: { operationId: "createNote", summary: "Create a note", tags: ["notes"], requestBody: { content: { "application/json": { schema: { type: "object", properties: { text: { type: "string" } } } } } }, responses: { 200: { description: "ok" } } },
        },
        "/notes/{id}": { delete: { operationId: "deleteNote", summary: "Delete a note", tags: ["notes"], parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], responses: { 200: { description: "ok" } } } },
      },
    });
  }
  if (req.headers["x-api-key"] !== API_KEY) return send(401, { error: "bad key" });
  if (req.method === "GET" && req.url === "/notes") return send(200, [{ id: "1", text: "first note" }]);
  return send(404, { error: "no route" });
});
await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
const specUrl = `http://127.0.0.1:${(api.address() as net.AddressInfo).port}/openapi.json`;

// ---- an MCP server over streamable HTTP (JSON answers) that wants `Authorization: Bearer <token>`
const MCP_TOKEN = `mt_${"5".repeat(12)}${Date.now().toString(36)}`;
const mcpSeen: Array<{ rpc: string | null; tokenOk: boolean }> = [];
const mcp = http.createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", () => {
    const tokenOk = req.headers.authorization === `Bearer ${MCP_TOKEN}`;
    let message: { id?: number | string; method?: string; params?: { protocolVersion?: string } } = {};
    try {
      message = JSON.parse(body);
    } catch {
      message = {};
    }
    mcpSeen.push({ rpc: message.method ?? null, tokenOk });
    if (!tokenOk) return res.writeHead(401, { "www-authenticate": 'Bearer realm="tasks"', "content-type": "application/json" }).end("{}");
    if (req.method !== "POST") return res.writeHead(405).end();
    if (message.id === undefined) return res.writeHead(202).end();
    const reply = (result: unknown) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }));
    if (message.method === "initialize") return reply({ protocolVersion: message.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "tasks", version: "1.0.0" } });
    if (message.method === "tools/list") {
      return reply({
        tools: [
          { name: "list_tasks", description: "List open tasks.", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } },
          { name: "add_task", description: "Add a task.", inputSchema: { type: "object", properties: { title: { type: "string" } } }, annotations: { readOnlyHint: false } },
        ],
      });
    }
    if (message.method === "tools/call") return reply({ content: [{ type: "text", text: "1. write the docs" }] });
    return reply({});
  });
});
await new Promise<void>((resolve) => mcp.listen(0, "127.0.0.1", resolve));
const mcpUrl = `http://127.0.0.1:${(mcp.address() as net.AddressInfo).port}/mcp`;

// ---- another program on Executor's dev default port, so the first setup must move up
const squatter = net.createServer();
const squatted = await new Promise<boolean>((resolve) => {
  squatter.once("error", () => resolve(false));
  squatter.listen(4399, "127.0.0.1", () => resolve(true));
});

const env: Record<string, string | undefined> = {
  ...process.env,
  OPEN_BOTS_DEV: "1",
  OPEN_BOTS_DEV_DIR: scratchState,
  OPEN_BOTS_SERVER_PORT: values["t3-port"],
  OPEN_BOTS_CONTROL_PORT: values["control-port"],
  OPEN_BOTS_WEB_PORT: values["web-port"],
  ...(process.env.OPEN_BOTS_EXECUTOR_ARCHIVE === undefined && fs.existsSync(cached) ? { OPEN_BOTS_EXECUTOR_ARCHIVE: cached } : {}),
};
for (const key of Object.keys(env)) if (/^(OPEN_BOTS_(T3_HOME|SERVER_HOME|SERVER_PORT|APPS_ALLOW_LOCAL|DEV_EXECUTOR)$|ANTHROPIC_|CLAUDE_CODE_USE_|AWS_)/.test(key)) delete env[key];
const layout = resolveLayout({ dev: true, env });
const paths = controlPaths(layout, { env });
const openbotsBin = path.join(repo, "apps/openbots/bin/openbots.mjs");
const openbots = (args: Array<string>, extra: Record<string, string> = {}) => execFileSync(process.execPath, [openbotsBin, "--dev", ...args], { encoding: "utf8", env: { ...env, ...extra }, maxBuffer: 16 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
const stack = ["start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!];
process.stdout.write(`private stack: server :${values["t3-port"]}, launcher API :${values["control-port"]}, web :${values["web-port"]}; state ${scratchState}; API ${specUrl}\n`);

const chrome = await launchChrome();
type Page = Awaited<ReturnType<typeof chrome.newPage>>;
async function press(page: Page, selector: string) {
  const box = (await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; el.scrollIntoView({ block: "center" }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`)) as { x: number; y: number } | null;
  if (box === null) throw new Error(`no element ${selector}`);
  for (const type of ["mousePressed", "mouseReleased"]) await page.send("Input.dispatchMouseEvent", { type, x: box.x, y: box.y, button: "left", clickCount: 1 });
}
async function typeInto(page: Page, selector: string, text: string) {
  await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, ""); el.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  await page.send("Input.insertText", { text });
}
async function until(page: Page, expression: string, timeout = 20_000): Promise<boolean> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try {
      if (await page.evaluate(`(() => { try { return !!(${expression}); } catch { return false; } })()`)) return true;
    } catch {
      // navigating
    }
    await sleep(150);
  }
  return false;
}
const text = (page: Page, selector: string) => page.evaluate(`document.querySelector(${JSON.stringify(selector)})?.innerText ?? null`) as Promise<string | null>;
const pairLink = () => {
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots(["pair", "--web-port", values["web-port"]!]))?.[0];
  if (!link) throw new Error("no pairing link");
  return link;
};
async function openForm(page: Page) {
  await page.goto(pairLink());
  await page.waitFor("[data-testid=app-shell]");
  await page.goto(`${web}/apps`);
  // A pasted address in the search becomes the entry (with the full catalog, the More menu has it too).
  await page.waitFor("[data-testid=apps-search]", { timeout: 90_000 });
  await typeInto(page, "[data-testid=apps-search]", specUrl);
  await page.waitFor("[data-testid=apps-url-row]");
  check("entry: a pasted address offers Add your own API", ((await text(page, "[data-testid=apps-url-row]")) ?? "").includes("Add your own API"), await text(page, "[data-testid=apps-url-row]"));
  await press(page, "[data-testid=apps-url-row]");
  await page.waitFor("[data-testid=url-address]");
  check("form: the pasted address is filled in", (await page.evaluate(`document.querySelector("[data-testid=url-address]").value`)) === specUrl);
  await typeInto(page, "[data-testid=url-name]", "Team Notes");
  await typeInto(page, "[data-testid=url-key]", API_KEY);
}
/** The managed Executor's address and key file, as the launcher recorded them. */
function managedExecutor() {
  const { config } = readExecutorConfig(paths, { dev: true });
  if (config === null || !("url" in config)) throw new Error(`no managed Executor is recorded: ${JSON.stringify(config)}`);
  return config;
}
/** The vault itself, as an observer (the script holds the scratch Executor's key; the page never does). */
async function vault(route: string) {
  const config = managedExecutor();
  const response = await fetch(new URL(route, config.url), { headers: { authorization: `Bearer ${fs.readFileSync(config.keyFile, "utf8").trim()}`, accept: "application/json" } });
  return response.json() as Promise<unknown>;
}
const filesUnder = (dir: string): Array<string> => {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? filesUnder(path.join(dir, entry.name)) : entry.isFile() ? [path.join(dir, entry.name)] : []));
  } catch {
    return [];
  }
};

try {
  // ---- port
  const setUp = openbots(["executor", "setup"]);
  const config = managedExecutor();
  const port = Number(new URL(config.url).port);
  if (squatted) check("port: 4399 taken, so the first setup recorded the next free port", port !== 4399 && port > 4399 && /4399 is in use/.test(setUp), { port, setUp });
  else check("port: 4399 was taken by someone else before this run; the setup still recorded a free port", port >= 4399, { port });

  // ---- off: a launcher started without the switch
  openbots(stack);
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(paths.controlDir, "token"), "utf8").trim() });
  const deadline = Date.now() + 180_000;
  let status = await control.executor();
  while (Date.now() < deadline && !(status.ok && status.value.reachable)) {
    await sleep(1500);
    status = await control.executor();
  }
  check("port: the launcher's start runs the real Executor on the recorded port", status.ok && status.value.reachable === true && status.value.url === config.url, status.ok ? { reachable: status.value.reachable, url: status.value.url, turnOn: status.value.turnOn } : status);
  const offList = await control.availableApps();
  check("off: the launcher says apps on this computer aren't allowed, and adds OpenAPI", offList.ok && offList.value.allowLocal === false && JSON.stringify(offList.value.custom) === '["mcp","openapi"]', offList.ok ? { allowLocal: offList.value.allowLocal, custom: offList.value.custom } : offList);
  let page = await chrome.newPage({ width: 1440, height: 900 });
  await openForm(page);
  await page.screenshot(path.join(shots, "01-form-1440-light.png"));
  check("form: the key is a password field", (await page.evaluate(`document.querySelector("[data-testid=url-key]").type`)) === "password");
  check("form: the kind is OpenAPI, from the address", (await page.evaluate(`document.querySelector("[data-testid=url-kind-openapi]")?.getAttribute("aria-pressed") ?? document.querySelector("[data-testid=url-kind-openapi]")?.getAttribute("data-pressed")`)) === "true");
  const before = apiSeen.length;
  await press(page, "[data-testid=url-add]");
  await page.waitFor("[data-testid=url-field-error]", { timeout: 30_000 });
  const refused = await text(page, "[data-testid=url-field-error]");
  check("off: the local spec is refused under the address in plain words", refused === "An address on this computer isn't allowed here.", refused);
  await page.screenshot(path.join(shots, "02-refused-local-1440-light.png"));
  check("off: OpenBots fetched nothing from the API", apiSeen.length === before, apiSeen.slice(before));
  const appsOff = (await vault("/v1/apps?owner=local")) as Array<{ name: string }>;
  check("off: nothing reached the vault", !appsOff.some((app) => app.name === "Team Notes"), appsOff.map((app) => app.name));
  await page.close();

  // ---- add: the same launcher restarted with OPEN_BOTS_APPS_ALLOW_LOCAL=1 (Executor keeps running)
  openbots(["restart", ...stack.slice(1)], { OPEN_BOTS_APPS_ALLOW_LOCAL: "1" });
  for (let tries = 0; tries < 120 && !((await control.executor().catch(() => null))?.ok === true); tries += 1) await sleep(1000);
  const onList = await control.availableApps();
  check("add: with the switch, the launcher allows apps on this computer", onList.ok && onList.value.allowLocal === true, onList.ok ? onList.value.allowLocal : onList);
  page = await chrome.newPage({ width: 1440, height: 900 });
  await openForm(page);
  await press(page, "[data-testid=url-add]");
  const found = await until(page, `document.querySelector("[data-testid=custom-found]")`, 60_000);
  check("add: the form shows what it found", found, await text(page, "[data-testid=url-field-error]"));
  await sleep(600);
  await page.screenshot(path.join(shots, "03-found-1440-light.png"));
  const foundText = (await text(page, "[data-testid=custom-found]")) ?? "";
  check("add: Found 3 tools", foundText.includes("Added Team Notes.") && foundText.includes("Found 3 tools."), foundText);
  const classes = (await page.evaluate(`[...document.querySelectorAll("[data-testid=custom-found-tool]")].map((el) => el.dataset.class).sort().join(",")`)) as string;
  check("add: one read, one write and one delete, in the app's classes", classes === "destructive,read,write", classes);
  check("add: it says where the key goes", ((await text(page, "[data-testid=custom-key-sent]")) ?? "").includes("X-API-Key header"), await text(page, "[data-testid=custom-key-sent]"));
  check("add: the key isn't on the page", !((await page.evaluate("document.body.innerText")) as string).includes(API_KEY) && (await page.evaluate(`document.querySelector("[data-testid=url-key]")?.value ?? ""`)) === "");
  const dark = await chrome.newPage({ width: 390, height: 844, dark: true });
  await dark.goto(pairLink());
  await dark.waitFor("[data-testid=app-shell]");

  // ---- catalog and call
  const catalog = await control.executorCatalog({ fresh: true });
  const app = catalog.ok ? catalog.value.apps.find((candidate) => candidate.name === "Team Notes") : undefined;
  const toolClasses = app === undefined ? undefined : [...app.tools, ...app.filtered].map((tool) => `${tool.appTool}:${tool.class}`).sort();
  check("catalog: grantable like any app, its tools classed read, write, destructive", JSON.stringify(toolClasses) === JSON.stringify(["notes.createNote:write", "notes.deleteNote:destructive", "notes.listNotes:read"]), toolClasses ?? (catalog.ok ? catalog.value.apps.map((each) => each.name) : catalog));
  const listed = ((await vault("/v1/apps?owner=local")) as Array<{ id: string; name: string; requirements: { accounts: Record<string, { provider: string }> } }>).find((each) => each.name === "Team Notes");
  const accountsOf = async (provider: string) => ((await vault("/v1/accounts?owner=local")) as Array<{ id: string; provider: string }>).filter((account) => account.provider === provider);
  const provider = listed?.requirements.accounts.service?.provider ?? "";
  const saved = await accountsOf(provider);
  check("add: the vault holds one saved key for it", saved.length === 1, saved);
  const running = managedExecutor();
  const called = await fetch(new URL("/v1/tools/call", running.url), {
    method: "POST",
    headers: { authorization: `Bearer ${fs.readFileSync(running.keyFile, "utf8").trim()}`, "content-type": "application/json" },
    body: JSON.stringify({ app: listed?.id, tool: "notes.listNotes", kind: "query", input: { accountId: saved[0]?.id, input: {} } }),
  }).then((response) => response.json() as Promise<{ status?: string; value?: unknown }>);
  check("call: the vault called the API with the key it holds", called.status === "completed" && apiSeen.some((entry) => entry.url === "/notes" && entry.keyOk), { called, seen: apiSeen.slice(-3) });

  // ---- mcp: a server that wants a token, added through the launcher API
  const wrong = await control.addCustomApp({ name: "Tasks", url: mcpUrl, kind: "mcp", key: "wrong-token-1234" });
  check("mcp: a token the server refuses is said so, under the key", !wrong.ok && (wrong as { code?: string }).code === "key_rejected", wrong);
  check("mcp: the refused add left no app in the vault", !((await vault("/v1/apps?owner=local")) as Array<{ name: string }>).some((each) => each.name === "Tasks"));
  const tasks = await control.addCustomApp({ name: "Tasks", url: mcpUrl, kind: "mcp", key: MCP_TOKEN });
  check("mcp: the right token is checked by the vault, 2 tools, sent as a bearer token", tasks.ok && tasks.value.tools === 2 && tasks.value.keyChecked === true && tasks.value.keySent?.name === "Authorization", tasks);
  check("mcp: OpenBots answered without the token", !JSON.stringify(tasks).includes(MCP_TOKEN) && !JSON.stringify(wrong).includes("wrong-token-1234"));
  const tasksCatalog = await control.executorCatalog({ fresh: true });
  const tasksApp = tasksCatalog.ok ? tasksCatalog.value.apps.find((candidate) => candidate.name === "Tasks") : undefined;
  const tasksClasses = tasksApp === undefined ? undefined : [...tasksApp.tools, ...tasksApp.filtered].map((tool) => `${tool.appTool}:${tool.class}`).sort();
  check("mcp: its tools are classed read and write", JSON.stringify(tasksClasses) === JSON.stringify(["add_task:write", "list_tasks:read"]), tasksClasses);
  check("mcp: the vault reached the server with the token", mcpSeen.some((entry) => entry.rpc === "tools/list" && entry.tokenOk));

  // ---- secret
  const vaultDir = path.join(scratchState, "executor", "data");
  // A file the running stack removes meanwhile is no file to hold it.
  const holds = (file: string) => {
    try {
      if (fs.statSync(file).size >= 64 * 1024 * 1024) return false;
      const bytes = fs.readFileSync(file);
      return bytes.includes(API_KEY) || bytes.includes(MCP_TOKEN);
    } catch {
      return false;
    }
  };
  const holding = filesUnder(scratchState).filter((file) => !file.startsWith(`${vaultDir}${path.sep}`) && holds(file));
  const inVault = filesUnder(vaultDir).filter(holds).map((file) => path.relative(vaultDir, file));
  process.stdout.write(`info the vault data dir has the key in plain text in: ${inVault.length === 0 ? "no file" : inVault.join(", ")}\n`);
  check("secret: no file of the launcher's state or logs holds either key", holding.length === 0, holding);
  const record = fs.readFileSync(path.join(paths.controlDir, "custom-apps.json"), "utf8");
  check("secret: the record names the app and where its key goes, never the key", record.includes(listed?.id ?? "?") && record.includes("X-API-Key") && !record.includes(API_KEY));

  // ---- the app's detail, then Remove
  await press(page, "[data-testid=custom-found-done]");
  await page.waitFor("[data-testid=app-detail]", { timeout: 30_000 });
  await sleep(800);
  await page.screenshot(path.join(shots, "04-detail-1440-light.png"));
  check("detail: its tool switches are there, as for any app", (await until(page, `document.querySelectorAll("[data-testid=tool-switch]").length === 3 || document.querySelector("[data-testid=tool-switches-toggle]")`, 15_000)) === true);
  await dark.goto(`${web}/apps`);
  await dark.waitFor("[data-testid=apps-search]", { timeout: 60_000 });
  await typeInto(dark, "[data-testid=apps-search]", specUrl);
  await dark.waitFor("[data-testid=apps-url-row]");
  await press(dark, "[data-testid=apps-url-row]");
  await dark.waitFor("[data-testid=url-address]");
  await typeInto(dark, "[data-testid=url-name]", "Team Notes");
  await typeInto(dark, "[data-testid=url-key]", "a-key-that-is-not-sent");
  await sleep(500);
  await dark.screenshot(path.join(shots, "05-form-390-dark.png"));
  await dark.close();
  if (tasks.ok) {
    const tasksProvider = ((await vault("/v1/apps?owner=local")) as Array<{ id: string; requirements: { accounts: Record<string, { provider: string }> } }>).find((each) => each.id === tasks.value.app.id)?.requirements.accounts.service?.provider ?? "";
    const gone = await control.removeApp(tasks.value.app.id);
    check("mcp: Remove takes the app and its saved token from the vault", gone.ok && gone.value.accounts === 1 && (await accountsOf(tasksProvider)).length === 0, gone);
  }
  await press(page, "[data-testid=detail-remove]");
  await page.waitFor("[data-testid=confirm-remove-app]");
  await page.screenshot(path.join(shots, "06-remove-1440-light.png"));
  await press(page, "[data-testid=confirm-remove-app]");
  await until(page, `!document.querySelector("[data-testid=remove-app-dialog]")`, 30_000);
  const after = (await vault("/v1/apps?owner=local")) as Array<{ name: string }>;
  check("remove: the vault has the app no more", !after.some((each) => each.name === "Team Notes"), after.map((each) => each.name));
  check("remove: its saved key is deleted from the vault too", (await accountsOf(provider)).length === 0);
  check("remove: OpenBots' record of it is gone", !fs.existsSync(path.join(paths.controlDir, "custom-apps.json")) || !fs.readFileSync(path.join(paths.controlDir, "custom-apps.json"), "utf8").includes(listed?.id ?? "?"));
  await page.close();
} finally {
  chrome.close();
  let stopped = true;
  try {
    openbots(["stop"]);
  } catch (error) {
    stopped = false;
    failures += 1;
    process.stdout.write(`FAIL its OpenBots did not stop; kept ${scratchState}: ${String((error as { stderr?: unknown }).stderr ?? error).trim()}\n`);
  }
  api.close();
  mcp.close();
  squatter.close();
  if (stopped && !values.keep) removeState(scratchState);
}
process.stdout.write(failures === 0 ? "all checks passed\n" : `${failures} check(s) failed\n`);
if (failures > 0) process.exit(1);
