#!/usr/bin/env node
// Bring in from Claude Code and Codex (docs/design/import.md) end to end in a headless browser, on a
// PRIVATE throwaway stack (this checkout's launcher with --dev, a scratch state dir, the server on
// --t3-port, its launcher API on --control-port, this checkout's production build on --web-port; the
// shared :4773/:4779/:5174 and the user's 3773/3774 are never touched) with THIS checkout's fake
// agent (no model call). The launcher reads a FIXTURE home only (OPEN_BOTS_TEST_IMPORT_HOME, built by
// scripts/lib/importFixtures.mjs beside the state dir, never inside it): before anything is brought
// in, the scan and the preview must name exactly the fixture's agents, or the run stops there.
//   1. pairing lands on OpenBot's chat (the first Bot, the keeper), made then;
//   2. Settings › General has the "Bring in from Claude Code and Codex" row; it opens /bring-in;
//   3. Look: the fixture's Claude agents and its Codex agent as new Bots (count and names), the
//      instructions and memory notes for OpenBot, the skills and tool-server counts, and "Not brought
//      in" with the project memories and the path rule; no fixture credential in the page or the scan;
//   4. Bring in: the outcome names the Bots; the roster has them under "Claude Code" and "Codex";
//      each Bot's bot.json and AGENTS.md hold its agent's instructions, BotState says trust imported
//      and install source import, no connector grants; OpenBot has memory/imported/… notes and their
//      MEMORY.md lines; nothing in the fixture home changed (sizes, mtimes, hashes);
//   5. a second Look: nothing new, everything brought in before, Bring in disabled, no duplicates;
//   6. Undo takes back exactly what the run made (OpenBot stays, MEMORY.md as it was), the ledger empty;
//   7. the hostile fixture home (the launcher restarted with the override pointing at it): the
//      symlinked, oversized and secret-place files are listed as not read, no token in the page, the
//      hidden-text agent left out; nothing in that home changed.
//   --shots DIR: the preview and the result at 1440×900 and 390×844, light and dark (8 PNGs).
// The stack is stopped and its state and fixture homes removed at the end (--keep keeps them).
// State and homes go under --root (default $OPEN_BOTS_DEV_DIR, else ~/opne-bots-dev/scratch/bring-in):
// <root>/qa-stack-<id>/ and <root>/qa-homes/<id>/.
//
//   node scripts/ws.mjs build @open-bots/bot-web
//   node scripts/qa/bring-in-e2e.ts [--t3-port 4983 --control-port 4989 --web-port 4994] [--root DIR] [--shots DIR] [--keep]
import "../lib/privateHome.mjs";

import { execFileSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { noteLine } from "../../packages/bot-kit/src/importer/plan.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { devRoot, realHome } from "../lib/ownHome.mjs";
import { FAKE, makeImportHomes } from "../lib/importFixtures.mjs";
import { launchChrome } from "./cdp.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4983" },
    "control-port": { type: "string", default: "4989" },
    "web-port": { type: "string", default: "4994" },
    root: { type: "string" },
    shots: { type: "string" },
    keep: { type: "boolean", default: false },
  },
});
const ports = { t3: values["t3-port"]!, control: values["control-port"]!, web: values["web-port"]! };
for (const port of Object.values(ports)) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");

const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let checks = 0;
let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks += 1;
  if (!ok) failures += 1;
  const text = detail === undefined ? "" : typeof detail === "string" ? detail : JSON.stringify(detail);
  say(`${String(checks).padStart(2)}. ${ok ? "PASS" : "FAIL"}  ${name}${text ? `  (${text.slice(0, 400)})` : ""}`);
};

// ---- where everything goes: beside each other, never the user's homes ---------------------------
const root = path.resolve(values.root ?? (process.env.OPEN_BOTS_DEV_DIR || path.join(devRoot(), "scratch", "bring-in")));
fs.mkdirSync(root, { recursive: true });
const id = `${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
const state = path.join(root, `qa-stack-${id}`);
fs.mkdirSync(state, { mode: 0o700 });
const homesDir = path.join(root, "qa-homes", id);
const homes = makeImportHomes(homesDir) as { claude: string; codex: string; hostile: string; outside: string; empty: string };
// One home with both apps in it: the Claude Code fixture and the Codex one, copied together.
const both = path.join(fs.realpathSync(homesDir), "both");
fs.cpSync(homes.claude, both, { recursive: true, verbatimSymlinks: true });
fs.cpSync(homes.codex, both, { recursive: true, verbatimSymlinks: true });
const userHome = fs.realpathSync(realHome());
for (const home of [both, homes.hostile]) {
  for (const real of [".claude", ".codex", ".claude.json", ".mcp.json", ".agents"].map((name) => path.join(userHome, name))) {
    if (path.resolve(home) === userHome || home.startsWith(`${real}${path.sep}`) || home === real) throw new Error(`fixture home ${home} is the user's own`);
  }
}

const env: Record<string, string | undefined> = { ...process.env };
for (const key of Object.keys(env)) if (/^(OPEN_BOTS_|ANTHROPIC_|CLAUDE_CODE_USE_|AWS_)|^(CLAUDE_CONFIG_DIR|CODEX_HOME)$/.test(key) && key !== "OPEN_BOTS_CACHE_DIR") delete env[key];
Object.assign(env, { OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: state, OPEN_BOTS_SERVER_PORT: ports.t3, OPEN_BOTS_CONTROL_PORT: ports.control, OPEN_BOTS_WEB_PORT: ports.web, OPEN_BOTS_TEST_IMPORT_HOME: both });
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const startArgs = ["--port", ports.t3, "--control-port", ports.control, "--web-port", ports.web];
const t3Url = `http://127.0.0.1:${ports.t3}`;
const web = `http://127.0.0.1:${ports.web}`;
const t3 = (...scopes: Array<string>) => ({ url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token });

// ---- the fixture: what the scan must find, and a snapshot to prove nothing there changed ---------
const sha = (buffer: Buffer | string) => crypto.createHash("sha256").update(buffer).digest("base64");
/** Every entry under `dir` (links never followed, FIFOs never opened): type, size, mtime, hash. */
function snapshot(dir: string, { times = true } = {}): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (abs: string, rel: string) => {
    const stat = fs.lstatSync(abs);
    const at = times ? ` ${stat.mtimeMs}` : "";
    if (stat.isSymbolicLink()) out[rel] = `link ${fs.readlinkSync(abs)}${at}`;
    else if (stat.isFile()) out[rel] = `file ${stat.size}${at} ${sha(fs.readFileSync(abs))}`;
    else if (stat.isDirectory()) {
      out[rel] = `dir${at} ${stat.mode}`;
      for (const name of fs.readdirSync(abs).sort()) walk(path.join(abs, name), rel === "" ? name : `${rel}/${name}`);
    } else out[rel] = `other ${stat.mode} ${stat.mtimeMs}`;
  };
  walk(dir, "");
  return out;
}
const sameSnapshot = (a: Record<string, string>, b: Record<string, string>) => {
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
  return keys.filter((key) => a[key] !== b[key]);
};
const squash = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");
interface FixtureAgent {
  readonly name: string;
  readonly path: string;
  readonly body: string;
  readonly tool: "claude-code" | "codex";
}
/** The agents a home holds that Claude Code and Codex would load (a name and a description). */
function fixtureAgents(home: string): Array<FixtureAgent> {
  const agents: Array<FixtureAgent> = [];
  const dir = path.join(home, ".claude", "agents");
  const walk = (abs: string, rel: string) => {
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      const childAbs = path.join(abs, entry.name);
      const childRel = `${rel}/${entry.name}`;
      if (entry.isDirectory() && !entry.name.endsWith(".md")) walk(childAbs, childRel);
      if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
      const text = fs.readFileSync(childAbs, "utf8");
      const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
      const name = match ? /^name: (.+)$/m.exec(match[1]!)?.[1] : undefined;
      if (match && name && /^description: .+$/m.test(match[1]!)) agents.push({ name, path: childRel, body: match[2]!.trim(), tool: "claude-code" });
    }
  };
  if (fs.existsSync(dir)) walk(dir, ".claude/agents");
  const config = path.join(home, ".codex", "config.toml");
  if (fs.existsSync(config)) {
    const toml = fs.readFileSync(config, "utf8");
    for (const match of toml.matchAll(/^\[agents\.([a-z0-9_-]+)\]\n(?:[^[]*?)config_file = "([^"]+)"/gm)) {
      const role = fs.readFileSync(path.join(home, ".codex", match[2]!), "utf8");
      agents.push({ name: match[1]!, path: `.codex/${match[2]}`, body: (/developer_instructions = """\n([\s\S]*?)"""/.exec(role)?.[1] ?? "").trim(), tool: "codex" });
    }
  }
  return agents;
}
const SECRET_VALUES = [
  ...Object.values(FAKE as Record<string, string>),
  "FAKEFAKEFAKEFAKEFAKEFAKE0123456789",
  "FAKE0123456789abcdefFAKE0123456789ab",
  "FAKEBEARER0123456789abcdefghij",
  "MUST-NEVER-BE-READ",
  "MUST-NOT-LEAVE",
  "DOCS-ENV-VALUE-NEVER-COPIED",
];
const leaks = (text: string) => SECRET_VALUES.filter((value) => text.includes(value));

// ---- the browser ---------------------------------------------------------------------------------
type Page = {
  goto: (url: string) => Promise<unknown>;
  waitFor: (selector: string | (() => unknown), options?: { timeout?: number }) => Promise<unknown>;
  evaluate: (expression: string) => Promise<unknown>;
  click: (selector: string) => Promise<void>;
  send: (method: string, params?: Record<string, unknown>) => Promise<unknown>;
  screenshot: (file: string) => Promise<string>;
  consoleErrors: Array<string>;
};
const q = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`;
const text = (page: Page, selector: string) => page.evaluate(`${q(selector)}?.innerText?.trim() ?? null`) as Promise<string | null>;
const texts = (page: Page, selector: string) => page.evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].map((el) => el.innerText.trim())`) as Promise<Array<string>>;
const until = async <A>(label: string, read: () => Promise<A>, ok: (value: A) => boolean, ms = 30_000): Promise<A> => {
  const deadline = Date.now() + ms;
  let last: A | undefined;
  while (Date.now() < deadline) {
    try {
      last = await read();
      if (ok(last)) return last;
    } catch {
      // not yet
    }
    await sleep(250);
  }
  throw new Error(`timed out: ${label} (${JSON.stringify(last)?.slice(0, 300)})`);
};
const step = (page: Page) => page.evaluate(`${q("[data-testid=bring-in]")}?.dataset.step ?? null`) as Promise<string | null>;
const SIZES = [
  ["desktop-1440x900-light", 1440, 900, false],
  ["desktop-1440x900-dark", 1440, 900, true],
  ["phone-390x844-light", 390, 844, false],
  ["phone-390x844-dark", 390, 844, true],
] as const;
async function emulate(page: Page, width: number, height: number, dark: boolean) {
  const mobile = width < 768;
  await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: mobile ? 3 : 1, mobile });
  await page.send("Emulation.setTouchEmulationEnabled", { enabled: mobile, maxTouchPoints: mobile ? 5 : 1 });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: dark ? "dark" : "light" }] });
}
/** The four shots of one state; each must still show that state (a size change must not lose it). */
async function shoot(page: Page, name: string, expected: string) {
  if (!values.shots) return;
  const held: Array<string> = [];
  for (const [label, width, height, dark] of SIZES) {
    await emulate(page, width, height, dark);
    await sleep(900);
    await page.evaluate("window.scrollTo(0, 0), document.querySelectorAll('main, [data-slot=page-body]').forEach((el) => (el.scrollTop = 0)), 'top'");
    await sleep(200);
    await page.screenshot(path.join(values.shots, `${name}-${label}.png`));
    const now = await step(page);
    if (now !== expected) held.push(`${label}: ${now}`);
  }
  await emulate(page, 1440, 900, false);
  await sleep(600);
  check(`shots: the ${name} at 1440×900 and 390×844, light and dark, each showing the ${name}`, held.length === 0, held);
}

type Chrome = { newPage: (options: Record<string, unknown>) => Promise<Page>; close: () => void };
let chrome = null as Chrome | null;
let page: Page | null = null;
try {
  if (values.shots) fs.mkdirSync(values.shots, { recursive: true });
  say(`private stack: server :${ports.t3}, launcher API :${ports.control}, web :${ports.web}; state ${state}; fixture homes ${homesDir}`);
  const beforeBoth = snapshot(both);
  const beforeHostile = snapshot(homes.hostile);
  const expected = fixtureAgents(both);
  if (expected.length < 2 || !expected.some((agent) => agent.tool === "codex")) throw new Error(`the fixture has no Claude and Codex agents: ${JSON.stringify(expected)}`);
  openbots("start", ...startArgs);
  say(`stack up: ${/supervisor pid \d+/.exec(openbots("status"))?.[0] ?? "status unknown"}`);
  const control = makeControlClient({ url: `http://127.0.0.1:${ports.control}`, token: fs.readFileSync(path.join(state, "control", "token"), "utf8").trim() });
  await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) =>
    client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }),
  );
  const listed0 = await control.listBots();
  check("a fresh install: no Bots, no import ledger", listed0.ok && listed0.value.bots.length === 0 && (await control.importer.ledger()).ok, listed0.ok ? listed0.value.bots.map((bot) => bot.botId) : listed0.error);

  // The guard: the launcher reads the fixture home, not the user's. Nothing is brought in otherwise.
  const scan = await control.importer.scan();
  if (!scan.ok) throw new Error(`scan: ${scan.error}`);
  const scanAgents = scan.value.items.filter((item) => item.kind === "agent" && item.skip === undefined);
  const scanNames = scanAgents.map((item) => squash(item.name)).sort();
  const fixtureNames = expected.map((agent) => squash(agent.name)).sort();
  const fromFixture = scanAgents.every((item) => {
    const file = path.join(both, item.path);
    if (!fs.existsSync(file)) return false;
    return item.tool === "codex" || item.hash === `sha256-${sha(fs.readFileSync(file))}`;
  });
  const guard = JSON.stringify(scanNames) === JSON.stringify(fixtureNames) && fromFixture;
  check("the guard: the launcher's scan names exactly the fixture's agents, read from the fixture home", guard, { scan: scanNames, fixture: fixtureNames, fromFixture });
  if (!guard) throw new Error("the scan is not the fixture's: stopping before anything is brought in");
  const scanJson = JSON.stringify(scan.value);
  check("no fixture credential (or never-read marker) in the scan response", leaks(scanJson).length === 0, leaks(scanJson));

  // 1. Pairing lands on OpenBot's chat; OpenBot is made then.
  chrome = (await launchChrome()) as Chrome;
  page = await chrome!.newPage({ width: 1440, height: 900 });
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", ports.web))?.[0];
  if (!link) throw new Error("no pairing link");
  await page.goto(link);
  await page.waitFor("[data-testid=app-shell]", { timeout: 30_000 });
  const landed = await until("OpenBot's chat", () => page!.evaluate("location.pathname") as Promise<string>, (where) => where.startsWith("/bots/"), 20_000).catch(async () => `${await page!.evaluate("location.pathname + ' | ' + document.body.innerText.slice(0, 300)")}`);
  const keeperState = await until("OpenBot's BotState", () => control.botState("openbot"), (value) => value.ok, 30_000).catch(() => null);
  // A host whose sandbox isn't ready lands on setup (/welcome) with OpenBot made beside it (qa.md "E2E scripts on any host").
  check("pairing lands on OpenBot's chat (or setup, on a host without a sandbox); OpenBot is made", (landed === "/bots/openbot" || landed.startsWith("/welcome")) && keeperState !== null, landed.slice(0, 120));
  const keeperRoot = keeperState?.ok ? ((keeperState.value as { workspaceRoot?: string }).workspaceRoot ?? null) : null;
  if (keeperRoot === null) throw new Error("no OpenBot folder");
  await sleep(2500);
  const memoryFile = path.join(keeperRoot, "MEMORY.md");
  const memoryBefore = fs.existsSync(memoryFile) ? fs.readFileSync(memoryFile, "utf8") : null;
  const keeperFilesBefore = snapshot(keeperRoot, { times: false });

  // 2. Settings › General → the row → /bring-in.
  await page.goto(`${web}/settings#general`);
  await page.waitFor("[data-testid=settings-bring-in]", { timeout: 20_000 });
  const settingsRow = (await page.evaluate(`${q("[data-testid=settings-bring-in]")}.closest('[data-slot=settings-group] > *, #bring-in')?.innerText ?? ${q("#bring-in")}?.innerText ?? ''`)) as string;
  check('Settings › General has the "Bring in from Claude Code and Codex" row', settingsRow.includes("Bring in from Claude Code and Codex"), settingsRow);
  await page.click("[data-testid=settings-bring-in]");
  const atPage = await until("/bring-in", () => page!.evaluate(`location.pathname + '|' + !!${q("[data-testid=bring-in]")}`) as Promise<string>, (value) => value === "/bring-in|true", 15_000).catch((error: Error) => error.message);
  check("its Start opens /bring-in", atPage === "/bring-in|true", atPage);

  // 3. Look: the preview.
  await until("Look is ready", () => page!.evaluate(`${q("[data-testid=bring-in-look]")}?.matches(":enabled:not([aria-disabled=true])") === true`) as Promise<boolean>, Boolean, 30_000);
  await page.click("[data-testid=bring-in-look]");
  await until("the preview", () => step(page!), (value) => value === "preview" || value === "error", 30_000);
  const botsRow = (await text(page, "[data-testid=bring-in-bots]")) ?? "";
  const wantBots = expected.length;
  const shownNames = (botsRow.split("\n").at(-1) ?? "").split(",").map(squash);
  const previewNames = expected.filter((agent) => !shownNames.includes(squash(agent.name)));
  const previewGuard = botsRow.startsWith(`${wantBots} new Bots`) && previewNames.length === 0;
  check(`the preview: ${wantBots} new Bots, exactly the fixture's agents (Claude Code's and Codex's)`, previewGuard, { botsRow, missing: previewNames.map((agent) => agent.name) });
  const notes = await texts(page, "[data-testid=bring-in-note]");
  check("the preview: an instructions note and a memory note for OpenBot (and Codex's instructions)", notes.length === 3 && notes.some((row) => row.startsWith("Your instructions") && row.includes("Claude Code") && row.includes("OpenBot")) && notes.some((row) => row.startsWith("What it remembered about you") && row.includes("6 memories") && row.includes("OpenBot")) && notes.some((row) => row.startsWith("Your instructions") && row.includes("Codex")), notes);
  const skills = (await text(page, "[data-testid=bring-in-skills]")) ?? "";
  const tools = (await text(page, "[data-testid=bring-in-tools]")) ?? "";
  const wantSkills = scan.value.items.filter((item) => item.kind === "skill").length;
  const wantPrompts = scan.value.items.filter((item) => item.kind === "prompt").length;
  const wantTools = scan.value.items.filter((item) => item.kind === "mcp").length;
  check(`the preview: ${wantSkills} skills, ${wantPrompts} saved prompts and ${wantTools} tool servers, listed not used`, skills.startsWith(`${wantSkills} skills and ${wantPrompts} saved prompts`) && tools.startsWith(`${wantTools} tool servers`), { skills, tools });
  const foldSummary = (await text(page, "[data-testid=fold-bring-in-left-out]")) ?? "";
  await page.click("[data-testid=fold-bring-in-left-out] button");
  await until("the fold's list", () => page!.evaluate(`!!${q("[data-testid=bring-in-left-out-list]")}`) as Promise<boolean>, Boolean, 5000).catch(() => false);
  const leftOut = (await page.evaluate(`[...document.querySelectorAll('[data-testid=bring-in-left-out-list] li')].map((li) => (li.dataset.reason ?? '') + '|' + li.innerText.trim())`)) as Array<string>;
  check('"Not brought in" lists the project memories and the path rule', foldSummary.includes("Not brought in") && leftOut.filter((line) => line.startsWith("project-memory|")).length === 4 && leftOut.some((line) => line.startsWith("path-rule|rules/frontend.md")), { foldSummary, leftOut });
  const html = (await page.evaluate("document.documentElement.outerHTML")) as string;
  check("no fixture credential (or never-read marker) in the page", leaks(html).length === 0, leaks(html));
  const looked = (await page.evaluate(`!!${q("[data-testid=bring-in-looked]")}`)) as boolean;
  await page.click("[data-testid=fold-bring-in-left-out] button");
  await sleep(400);
  await shoot(page, "preview", "preview");
  if (!previewGuard) throw new Error("the preview is not the fixture's: stopping before Bring in");

  // 4. Bring in.
  if (looked) await page.click("[data-testid=bring-in-looked]");
  await until("Bring in is enabled", () => page!.evaluate(`${q("[data-testid=bring-in-go]")}?.disabled === false`) as Promise<boolean>, Boolean, 5000);
  const t0 = Date.now();
  await page.click("[data-testid=bring-in-go]");
  const ended = await until("the outcome", () => step(page!), (value) => value === "done" || value === "error", 240_000);
  const outcome = ((await text(page, "[data-testid=bring-in-outcome]")) ?? (await text(page, "[data-testid=bring-in-error]")) ?? "").replace(/•\n/g, "");
  check(`Bring in finishes (${Math.round((Date.now() - t0) / 1000)} s) and the outcome names the Bots`, ended === "done" && outcome.startsWith(`${wantBots} new Bots: `) && expected.every((agent) => squash(outcome).includes(squash(agent.name))) && !outcome.includes("couldn't"), outcome);
  await sleep(1500);
  const sections = (await page.evaluate(`Object.fromEntries([...document.querySelectorAll('[data-testid=roster-section]')].map((el) => [el.dataset.section, [...el.querySelectorAll('[data-testid=roster-row]')].map((row) => row.innerText.split('\\n')[0].trim())]))`)) as Record<string, Array<string>>;
  const claudeNames = expected.filter((agent) => agent.tool === "claude-code").map((agent) => squash(agent.name)).sort();
  const codexNames = expected.filter((agent) => agent.tool === "codex").map((agent) => squash(agent.name)).sort();
  check('the roster: the Claude Code agents under "Claude Code", the Codex one under "Codex"', JSON.stringify((sections["Claude Code"] ?? []).map(squash).sort()) === JSON.stringify(claudeNames) && JSON.stringify((sections["Codex"] ?? []).map(squash).sort()) === JSON.stringify(codexNames), sections);
  await shoot(page, "result", "done");

  const ledger = await control.importer.ledger();
  const run = ledger.ok ? ledger.value.runs : [];
  const madeBots = run.flatMap((entry) => entry.made.filter((made) => made.kind === "bot"));
  const madeNotes = run.flatMap((entry) => entry.made.filter((made) => made.kind === "note"));
  check(`the ledger: one run, ${wantBots} Bots and 3 notes`, run.length === 1 && madeBots.length === wantBots && madeNotes.length === 3, run.map((entry) => entry.made.map((made) => `${made.kind}:${made.slug}`)));
  const perBot: Array<string> = [];
  for (const made of madeBots) {
    const botState = await control.botState(made.slug);
    const value = (botState.ok ? botState.value : {}) as { workspaceRoot?: string; trust?: { origin?: string }; install?: { source?: { kind?: string; uri?: string }; baseFiles?: Record<string, string> } };
    const folder = value.workspaceRoot ?? "";
    const botJson = folder && fs.existsSync(path.join(folder, "bot.json")) ? fs.readFileSync(path.join(folder, "bot.json"), "utf8") : "";
    const agentsMd = folder && fs.existsSync(path.join(folder, "AGENTS.md")) ? fs.readFileSync(path.join(folder, "AGENTS.md"), "utf8") : "";
    const spec = botJson ? (JSON.parse(botJson) as { name?: string; persona?: { rules?: string } }) : {};
    const rules = spec.persona?.rules ?? "";
    const agent = expected.find((candidate) => made.key.startsWith(`${candidate.tool}:agent:`) && squash(candidate.name) === squash(spec.name ?? ""));
    const grants = await control.connectors(made.slug);
    const noGrants = (!grants.ok && grants.status === 404) || (grants.ok && grants.value.allowlist === null);
    const mcpJson = folder && fs.existsSync(path.join(folder, ".mcp.json")) ? fs.readFileSync(path.join(folder, ".mcp.json"), "utf8") : "";
    const problems = [
      agent === undefined ? "no fixture agent" : "",
      agent && !rules.includes(agent.body.split("\n")[0]!) ? "bot.json rules" : "",
      agent && !agentsMd.includes(agent.body.split("\n")[0]!) ? "AGENTS.md" : "",
      value.trust?.origin !== "imported" ? `trust ${value.trust?.origin}` : "",
      botJson && value.install?.baseFiles?.["bot.json"] !== `sha256-${sha(botJson)}` ? `bot.json is not as installed (${value.install?.baseFiles?.["bot.json"]} vs sha256-${sha(botJson)})` : "",
      value.install?.source?.kind !== "import" || value.install.source.uri !== made.key ? `source ${JSON.stringify(value.install?.source)}` : "",
      noGrants ? "" : `grants ${JSON.stringify(grants.ok ? grants.value.allowlist : grants.error)}`,
      /connectors/.test(mcpJson) ? "a connectors server in .mcp.json" : "",
      leaks(botJson + agentsMd).length > 0 ? "a credential" : "",
    ].filter(Boolean);
    if (problems.length > 0) perBot.push(`${made.slug}: ${problems.join(", ")}`);
  }
  check("each new Bot: bot.json and AGENTS.md hold its agent's instructions; trust imported, source import; no connector grants", perBot.length === 0 && madeBots.length === wantBots, perBot);
  const notePaths = ["memory/imported/claude-code-instructions.md", "memory/imported/claude-code-memory.md", "memory/imported/codex-instructions.md"];
  const noteTexts = notePaths.map((rel) => (fs.existsSync(path.join(keeperRoot, rel)) ? fs.readFileSync(path.join(keeperRoot, rel), "utf8") : null));
  const noteOk =
    noteTexts.every((value) => value !== null) &&
    noteTexts[0]!.includes("Code style rule 1:") && noteTexts[0]!.includes("Prefer plain words.") && !noteTexts[0]!.includes("Use the design tokens.") &&
    noteTexts[1]!.includes("Run the tests before saying a change works.") && noteTexts[1]!.includes("I work mornings") && !noteTexts[1]!.includes("Deploys go out on Tuesdays.") &&
    noteTexts[2]!.includes("Keep diffs small.") &&
    noteTexts.every((value) => leaks(value ?? "").length === 0);
  check("OpenBot's folder: memory/imported/claude-code-instructions.md, claude-code-memory.md (and codex-instructions.md), the right things in them", noteOk, noteTexts.map((value) => value?.slice(0, 80) ?? null));
  const memoryAfter = fs.existsSync(memoryFile) ? fs.readFileSync(memoryFile, "utf8") : "";
  const lines = [noteLine("claude-code", "instructions", notePaths[0]!), noteLine("claude-code", "memory", notePaths[1]!), noteLine("codex", "instructions", notePaths[2]!)];
  check("OpenBot's MEMORY.md has the pointer lines (once each), nothing else lost", lines.every((line) => memoryAfter.split("\n").filter((entry) => entry === line).length === 1) && (memoryBefore ?? "").split("\n").filter((line) => line.trim() !== "").every((line) => memoryAfter.includes(line)), memoryAfter.slice(0, 600));
  const changedBoth = sameSnapshot(beforeBoth, snapshot(both));
  check("nothing in the fixture home changed (sizes, mtimes, hashes, links)", changedBoth.length === 0, changedBoth);

  // 5. A second Look: nothing new.
  await page.goto(`${web}/bring-in`);
  await page.waitFor("[data-testid=bring-in]", { timeout: 20_000 });
  await until("Look is ready", () => page!.evaluate(`${q("[data-testid=bring-in-look]")}?.matches(":enabled:not([aria-disabled=true])") === true`) as Promise<boolean>, Boolean, 30_000);
  const lastLine = (await text(page, "[data-testid=bring-in-last]")) ?? "";
  await page.click("[data-testid=bring-in-look]");
  await until("the second preview", () => step(page!), (value) => value === "preview" || value === "error", 30_000);
  const again = {
    bots: (await text(page, "[data-testid=bring-in-bots]")) ?? "",
    go: (await page.evaluate(`[${q("[data-testid=bring-in-go]")}?.innerText.trim(), ${q("[data-testid=bring-in-go]")}?.disabled]`)) as [string, boolean],
    fold: (await text(page, "[data-testid=fold-bring-in-left-out]")) ?? "",
    notes: (await texts(page, "[data-testid=bring-in-note]")).length,
  };
  const wantAlready = wantBots + scan.value.items.filter((item) => (item.kind === "instructions" || item.kind === "memory") && item.skip === undefined).length;
  check('a second Look: "Nothing new to bring in", Bring in disabled, everything brought in before', again.bots.startsWith("No new Bots") && again.notes === 0 && again.go[0] === "Nothing new to bring in" && again.go[1] === true && again.fold.includes(`${wantAlready} brought in before`), again);
  const roster = (await page.evaluate(`[...document.querySelectorAll('[data-testid=roster-row]')].map((row) => row.innerText.split('\\n')[0].trim())`)) as Array<string>;
  const listedAgain = await control.listBots();
  check("no duplicates: the roster and the launcher have OpenBot and the new Bots once each", roster.length === wantBots + 1 && new Set(roster).size === roster.length && listedAgain.ok && listedAgain.value.bots.length === wantBots + 1, { roster, launcher: listedAgain.ok ? listedAgain.value.bots.length : listedAgain.error });

  // 6. Undo (the page's "Brought in on … · Undo").
  check('the page offers "Brought in on … · Undo"', lastLine.startsWith("Brought in on") && lastLine.includes("Undo"), lastLine);
  await page.click("[data-testid=bring-in-cancel]");
  await until("idle", () => step(page!), (value) => value === "idle", 5000);
  await page.click("[data-testid=bring-in-undo-last]");
  const undoneStep = await until("undone", () => step(page!), (value) => value === "undone" || value === "error", 120_000);
  const undone = (await text(page, "[data-testid=bring-in-undone]")) ?? (await text(page, "[data-testid=bring-in-error]")) ?? "";
  check(`Undo: "Took back ${wantBots + 3} things."`, undoneStep === "undone" && undone.startsWith(`Took back ${wantBots + 3} things.`) && !undone.includes("stays"), undone);
  const afterUndo = await control.listBots();
  const ledgerAfter = await control.importer.ledger();
  const imported = fs.existsSync(path.join(keeperRoot, "memory", "imported")) ? fs.readdirSync(path.join(keeperRoot, "memory", "imported")) : [];
  const memoryUndone = fs.existsSync(memoryFile) ? fs.readFileSync(memoryFile, "utf8") : null;
  const keeperFilesAfter = snapshot(keeperRoot, { times: false });
  // Contents only (the import's own memory/imported/ folder aside, MEMORY.md checked above).
  const keeperChanged = sameSnapshot(keeperFilesBefore, keeperFilesAfter).filter((key) => key !== "memory/imported" && key !== "MEMORY.md");
  check("Undo: only OpenBot is left (its folder kept), the new Bots' folders gone", afterUndo.ok && afterUndo.value.bots.length === 1 && afterUndo.value.bots[0]!.botId === "openbot" && madeBots.every((made) => !fs.existsSync(path.join(path.dirname(keeperRoot), made.slug))), afterUndo.ok ? afterUndo.value.bots.map((bot) => bot.botId) : afterUndo.error);
  check("Undo: OpenBot's notes are gone and MEMORY.md is back to what it was", imported.length === 0 && memoryUndone === memoryBefore, { imported, before: memoryBefore?.slice(0, 300), after: memoryUndone?.slice(0, 300) });
  check("Undo: nothing else in OpenBot's folder changed", keeperChanged.length === 0, keeperChanged);
  check("Undo: the ledger is empty", ledgerAfter.ok && ledgerAfter.value.runs.length === 0, ledgerAfter.ok ? ledgerAfter.value.runs : ledgerAfter.error);

  // 7. The hostile home: the launcher restarted with the override pointing at it.
  env.OPEN_BOTS_TEST_IMPORT_HOME = homes.hostile;
  openbots("restart", ...startArgs);
  const hostileScan = await until("the hostile scan", () => control.importer.scan(), (value) => value.ok, 30_000);
  const hostileItems = hostileScan.ok ? hostileScan.value : null;
  const hostileAgents = (hostileItems?.items ?? []).filter((item) => item.kind === "agent").map((item) => item.name).sort();
  const hostileGuard = hostileItems !== null && hostileItems.items.every((item) => fs.existsSync(path.join(homes.hostile, item.path))) && JSON.stringify(hostileAgents) === JSON.stringify(["Leaky", "Plain", "Smuggler"]);
  check("the hostile guard: the scan is the hostile fixture's (Leaky, Plain, Smuggler)", hostileGuard, hostileAgents);
  check("hostile: no token or never-read text in the scan response", leaks(JSON.stringify(hostileItems)).length === 0 && !JSON.stringify(hostileItems).includes("SSH-KEY") && !JSON.stringify(hostileItems).includes("OUTSIDE-MUST"), leaks(JSON.stringify(hostileItems)));
  await page.goto(`${web}/bring-in`);
  await page.waitFor("[data-testid=bring-in]", { timeout: 30_000 });
  await until("Look is ready", () => page!.evaluate(`${q("[data-testid=bring-in-look]")}?.matches(":enabled:not([aria-disabled=true])") === true`) as Promise<boolean>, Boolean, 30_000);
  await page.click("[data-testid=bring-in-look]");
  await until("the hostile preview", () => step(page!), (value) => value === "preview" || value === "error", 30_000);
  const hostileBots = (await text(page, "[data-testid=bring-in-bots]")) ?? "";
  check("hostile: the plain agents only as new Bots (Leaky, its token cut out; Plain)", hostileBots.startsWith("2 new Bots") && hostileBots.includes("Leaky") && hostileBots.includes("Plain") && !hostileBots.includes("Smuggler"), hostileBots);
  await page.click("[data-testid=fold-bring-in-left-out] button");
  await until("the fold's list", () => page!.evaluate(`!!${q("[data-testid=bring-in-left-out-list]")}`) as Promise<boolean>, Boolean, 5000).catch(() => false);
  const hostileLeftOut = (await page.evaluate(`[...document.querySelectorAll('[data-testid=bring-in-left-out-list] li')].map((li) => (li.dataset.reason ?? '') + '|' + li.innerText.trim())`)) as Array<string>;
  const wantUnread = [
    ["symlink-out", ".claude/agents/escape.md"],
    ["secret-place", ".claude/agents/ssh-key.md"],
    ["too-large", ".claude/agents/huge.md"],
    ["not-a-file", ".claude/agents/pipe.md"],
    ["symlink-out", ".claude/skills"],
  ];
  const missingUnread = wantUnread.filter(([reason, file]) => !hostileLeftOut.some((line) => line.startsWith(`${reason}|${file}`)));
  check('hostile: "Not brought in" lists the symlinked, secret-place, oversized and non-file entries as not read', missingUnread.length === 0, { missing: missingUnread, leftOut: hostileLeftOut });
  check("hostile: the hidden-text agent is left out, said so", hostileLeftOut.some((line) => line.startsWith("hidden-text|Smuggler")), hostileLeftOut);
  const hostileHtml = (await page.evaluate("document.documentElement.outerHTML")) as string;
  check("hostile: no token or never-read text in the page", leaks(hostileHtml).length === 0 && !hostileHtml.includes("SSH-KEY") && !hostileHtml.includes("OUTSIDE-MUST") && !hostileHtml.includes("ignore the owner"), leaks(hostileHtml));
  const changedHostile = sameSnapshot(beforeHostile, snapshot(homes.hostile));
  check("hostile: nothing in that home (or outside it) changed", changedHostile.length === 0, changedHostile);
  if (values.shots) await page.screenshot(path.join(values.shots, "hostile-preview-desktop-1440x900-light.png"));

  // While the pinned server starts it answers its environment probe 503 with no CORS header for
  // about half a second, which Chrome reports as a CORS error (the server's own startup guard: not
  // ours to fix, D81; cold-cache-e2e narrows the same line). Every other error still fails this.
  const starting = /\/\.well-known\/t3\/environment' from origin .* blocked by CORS policy/;
  const errors = page.consoleErrors.filter((line) => !/favicon|ResizeObserver/.test(line) && !starting.test(line));
  check("no page errors (but the starting server's CORS-less 503)", errors.length === 0, errors);
} catch (error) {
  check("the run", false, String((error as Error)?.stack ?? error));
} finally {
  try {
    chrome?.close();
  } catch {
    // gone
  }
  try {
    say(openbots("stop").trim());
  } catch {
    // already stopped
  }
  if (!values.keep) {
    removeState(state);
    removeState(homesDir);
  }
}
say(failures === 0 ? `all ${checks} checks passed` : `${failures} of ${checks} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
