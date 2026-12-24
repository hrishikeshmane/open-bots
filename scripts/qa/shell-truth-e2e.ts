#!/usr/bin/env node
// The shell says what is true (qa-fresh group G5), end to end on a PRIVATE throwaway server (this
// checkout's launcher, a scratch state dir, its own ports) with the fake agent, in headless Chrome
// against the web app the launcher serves from this checkout's build (`node scripts/ws.mjs build
// @open-bots/bot-web` first):
//   - Q-08 a Bot whose last turn failed while you were in another chat: its row is unread and in
//     plain words, never the provider's error;
//   - Q-31 a routine run: the prompt the Bot receives names no product but OpenBots, no row or chat
//     line shows the server's note for the model, and the model-switch chip (if any) names a model
//     the Bot can use; after a restart cut a reply, the row previews the Bot's words, not the
//     server's "Continue where you left off" prompt;
//   - Q-22 the open Bot's row says the reply, not "Waiting on results", once the run is over;
//   - Q-09 search for the intro's words finds the Bot's hello, never the hidden intro as "You: …";
//   - Q-14 the tab title names the page;
//   - Q-11 an address for a chat that does not exist says so within 3 s of the page loading (until the words are on the page) and offers the home chat;
//   - Q-23 the sidebar resizer shows a ring when Tab lands on it.
// Screenshots at 1440x900, light.
//
//   node scripts/qa/shell-truth-e2e.ts [--web-port 5316 --t3-port 5305 --control-port 5306] [--out DIR] [--keep]
import "../lib/privateHome.mjs";

import { execFileSync, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { introIds, introMessage } from "../../packages/bot-kit/src/bots/intro.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { integrityOf } from "../../packages/bot-kit/src/domain/index.ts";
import { withRoutinesSession, withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5316" },
    "t3-port": { type: "string", default: "5305" },
    "control-port": { type: "string", default: "5306" },
    out: { type: "string", default: path.join(os.tmpdir(), "shell-truth-shots") },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "shell-truth-e2e-state-"));
const env = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]! };
const ports = ["--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!];
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const say = (text: string) => process.stdout.write(`${text}\n`);
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const FAKE = { instanceId: "fake", model: "default" };
/** Words of another product a person or a model must never read. */
const FOREIGN = /T3 Code|\bT3\b/;

let exitCode = 0;
try {
  openbots("start", ...ports);
  const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
  let cached: { readonly token: string; readonly at: number } | null = null;
  const t3 = (...scopes: Array<string>) => {
    if (scopes.length > 0) return { url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token };
    if (cached === null || Date.now() - cached.at > 10 * 60_000) cached = { token: (JSON.parse(openbots("token", "--json")) as { token: string }).token, at: Date.now() };
    return { url: t3Url, token: cached.token };
  };
  const register = () =>
    withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) =>
      client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }),
    );
  await register();
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);

  async function makeBot(slug: string, name: string, color: string) {
    const workspaceRoot = path.join(listing.ok ? listing.value.root : "", slug);
    await control.createBotFolder(slug);
    const spec = { specVersion: 1, id: slug, version: "1.0.0", name, description: `${name} for the shell checks.`, avatar: { shape: "squircle", color }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa shell-truth" } };
    const botJson = `${JSON.stringify(spec, null, 2)}\n`;
    const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot, title: name }));
    await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
    const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: name, model: FAKE, runtimeMode: "approval-required" }));
    await withT3Script(t3(), (client) => client.pinThread(threadId));
    const state = { ...(botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot, homeThreadId: threadId, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown>), generated: { "bot.json": integrityOf(botJson) } };
    const saved = await control.putBotState(slug, state as never, { create: true });
    if (!saved.ok) throw new Error(`BotState ${slug}: ${saved.error}`);
    return { slug, name, projectId, threadId, spec };
  }
  /** Waits until the thread is idle with at least `users` user messages. */
  async function idle(threadId: string, users: number, ms = 240_000) {
    const started = Date.now();
    for (;;) {
      const view = await withT3Script(t3(), (client) => client.thread(threadId)).catch(() => null);
      if (view !== null && !view.running && view.userMessages >= users) return view;
      if (Date.now() - started > ms) throw new Error(`thread ${threadId} not idle with ${users} user messages after ${ms / 1000} s`);
      await sleep(500);
    }
  }

  const alpha = await makeBot("alpha", "Alpha", "#7c6cf2");
  const beta = await makeBot("beta", "Beta", "#0f9d8a");
  const gamma = await makeBot("gamma", "Gamma", "#d9534f");
  const delta = await makeBot("delta", "Delta", "#e08a00");
  const echo = await makeBot("echo", "Echo", "#3b82f6");
  check("five Bots made on the private server", true);

  // Q-08: Alpha's turn fails; nobody opens Alpha's chat.
  await withT3Script(t3(), (client) => client.send(alpha.threadId, "/fail"));
  // Q-09: the creation intro on Echo's home chat, sent the way the app sends it (its fixed ids).
  const intro = introIds(echo.threadId);
  await withT3Script(t3(), (client) => client.send(echo.threadId, introMessage({ spec: { requiredConnectors: [] }, granted: [], driver: "acp" }), intro));
  // Q-31: a routine in Delta's home chat, run now.
  const routine = await withT3Script(t3("orchestration:operate", "orchestration:read"), (client) =>
    client.upsertRoutine({ title: "Morning check", prompt: "Say good morning in one line.", enabled: false, schedule: { type: "daily", timeOfDay: "07:00" }, projectId: delta.projectId as never, threadId: delta.threadId as never, model: FAKE }),
  );
  await withT3Script(t3("orchestration:operate", "orchestration:read"), (client) => client.runRoutineNow(routine.id));
  // Q-31: a reply in Gamma's chat cut by a restart.
  await withT3Script(t3(), (client) => client.send(gamma.threadId, "/slow This is the reply the restart cuts off halfway through its sentence"));
  await sleep(3_000);
  openbots("restart", ...ports);
  cached = null;
  await register();
  await idle(alpha.threadId, 1);
  await idle(echo.threadId, 1);
  await idle(gamma.threadId, 1, 120_000);
  const deltaView = await idle(delta.threadId, 1);
  const echoed = deltaView.assistantText;
  check("Q-31 the routine ran and the fake agent echoed its prompt", echoed.includes("good morning"), deltaView.assistantText.slice(0, 300));
  check("Q-31 the prompt the Bot received names no product but OpenBots", !FOREIGN.test(echoed), echoed.slice(0, 300));
  // Q-22: a reply in the chat that will be open.
  await withT3Script(t3(), (client) => client.send(beta.threadId, "Hello Beta, a short one please."));
  await idle(beta.threadId, 1);

  const out = path.resolve(values.out!);
  fs.mkdirSync(out, { recursive: true });
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  const web = `http://127.0.0.1:${values["web-port"]}`;
  const json = (label: string, body: string) => ({ eval: `JSON.stringify({ label: ${JSON.stringify(label)}, value: (() => { ${body} })() })` });
  const row = (label: string, slug: string) =>
    json(label, `const node = document.querySelector('[data-testid=roster-row][data-slug=${slug}]'); const link = node?.querySelector('a[data-unread], a[data-row-control]'); return { status: node?.getAttribute('data-status') ?? null, unread: node?.querySelector('[data-unread]') !== null && node?.querySelector('[data-unread]') !== undefined, dot: node?.querySelector('[data-status-dot]')?.getAttribute('data-status-dot') ?? null, text: node?.textContent ?? null };`);
  const chatText = (label: string) => json(label, `return document.querySelector('[data-testid=chat-feed]')?.textContent ?? document.querySelector('main')?.textContent ?? null;`);
  const title = (label: string) => json(label, "return document.title;");
  const waitFor = (expression: string, ms: number) => ({ eval: `new Promise((resolve) => { const started = Date.now(); const tick = () => { let ok = false; try { ok = !!(${expression}); } catch {} if (ok || Date.now() - started > ${ms}) resolve('noop'); else setTimeout(tick, 150); }; tick(); })` });
  const steps: Array<Record<string, unknown>> = [
    { viewport: [1440, 900] },
    { goto: link },
    { waitFor: "[data-testid=app-shell]" },
    { goto: `${web}/bots/beta` },
    { waitFor: "[data-testid=roster-row][data-slug=alpha]" },
    waitFor("document.querySelector('[data-testid=roster-row][data-slug=gamma]')?.textContent.length > 6", 8_000),
    { sleep: 4_000 },
    row("alpha", "alpha"),
    row("beta", "beta"),
    row("gamma", "gamma"),
    row("delta", "delta"),
    row("echo", "echo"),
    title("title-chat"),
    { screenshot: path.join(out, "01-rows-1440-light.png") },
    // Q-22: the open Bot gets a reply now (sent once that shot is written); sample its row for 12 s.
    {
      eval: `new Promise((resolve) => { const samples = []; const started = Date.now(); const tick = () => { const row = document.querySelector('[data-testid=roster-row][data-slug=beta]'); const feed = document.querySelector('[data-testid=chat-feed]')?.textContent ?? ''; samples.push({ t: Date.now() - started, row: row?.textContent ?? null, status: row?.getAttribute('data-status') ?? null, replied: feed.includes('second hello') && feed.split('second hello').length > 2 }); if (Date.now() - started > 12000) resolve(JSON.stringify({ label: 'beta-samples', value: samples })); else setTimeout(tick, 100); }; tick(); })`,
    },
    { goto: `${web}/bots/delta` },
    waitFor("document.querySelector('[data-testid=chat-feed]')?.textContent.includes('good morning')", 15_000),
    { sleep: 1_000 },
    chatText("delta-chat"),
    { screenshot: path.join(out, "02-routine-chat-1440-light.png") },
    { goto: `${web}/bots/gamma` },
    { sleep: 3_000 },
    chatText("gamma-chat"),
    { screenshot: path.join(out, "03-restart-chat-1440-light.png") },
    { goto: `${web}/bots/search?q=${encodeURIComponent("tell me what you need")}` },
    waitFor("document.querySelectorAll('[data-testid=search-result]').length > 0", 15_000),
    { sleep: 1_500 },
    json("search", "return [...document.querySelectorAll('[data-testid=search-result]')].map((node) => node.textContent);"),
    { screenshot: path.join(out, "04-search-1440-light.png") },
    { goto: `${web}/settings` },
    { sleep: 2_500 },
    title("title-settings"),
    // The clock starts once the page has loaded (browser.mjs `goto` waits for its load event) and
    // stops when the words are on the page: an observer notes the moment, so the poll's 150 ms and
    // the browser's answers to the next steps are not counted.
    { goto: `${web}/bots/beta/chats/thread-that-does-not-exist` },
    // Where the time goes (the page's own main-thread work, or waiting): long tasks since the navigation.
    { eval: "window.__missingTasks = [], new PerformanceObserver((list) => { for (const entry of list.getEntries()) window.__missingTasks.push({ start: entry.startTime, ms: entry.duration }); }).observe({ type: 'longtask', buffered: true }), 'noop'" },
    { eval: "window.__missingStart = Date.now(), window.__missingAt = document.querySelector('[data-testid=chat-missing]') ? Date.now() : null, window.__missingAt === null && new MutationObserver((_, observer) => { if (document.querySelector('[data-testid=chat-missing]')) { window.__missingAt = Date.now(); observer.disconnect(); } }).observe(document, { subtree: true, childList: true }), 'noop'" },
    waitFor("document.querySelector('[data-testid=chat-missing]')", 20_000),
    json("missing", "const node = document.querySelector('[data-testid=chat-missing]'); const at = window.__missingAt ?? Date.now(); const nav = performance.getEntriesByType('navigation')[0]; const load = nav ? nav.loadEventEnd : null; const words = at - performance.timeOrigin; const since = (from) => window.__missingTasks.filter((task) => task.start >= from && task.start < words); const busy = (tasks) => Math.round(tasks.reduce((sum, task) => sum + task.ms, 0)); return { ms: at - window.__missingStart, polledMs: Date.now() - window.__missingStart, text: node?.textContent ?? null, home: node?.querySelector('a')?.getAttribute('href') ?? null, phases: { navToLoad: load === null ? null : Math.round(load), navToWords: Math.round(words), longTaskMsSinceNav: busy(since(0)), longTaskMsSinceLoad: load === null ? null : busy(since(load)), longTasksSinceLoad: load === null ? null : since(load).length, cores: navigator.hardwareConcurrency } };"),
    { screenshot: path.join(out, "05-missing-chat-1440-light.png") },
    { goto: `${web}/bots/beta` },
    { waitFor: "[data-testid=sidebar-resizer]" },
    { sleep: 1_500 },
    { eval: "document.querySelector('[data-testid=composer] textarea, [contenteditable=true]')?.blur(), document.body.focus(), 'noop'" },
  ];
  // Tab once (the keyboard is the last input, so focus shows as :focus-visible), then focus the
  // resizer the way Tab reaches it; read its ring once the colour has faded in.
  steps.push(
    { press: "Tab" },
    { eval: "document.querySelector('[data-testid=sidebar-resizer]')?.focus(), 'noop'" },
    { sleep: 600 },
    json("ring", "const el = document.querySelector('[data-testid=sidebar-resizer]'); if (!el) return null; const after = getComputedStyle(el, '::after'); return { tabIndex: el.tabIndex, focused: document.activeElement === el, focusVisible: el.matches(':focus-visible'), background: after.backgroundColor, width: after.width, outline: getComputedStyle(el).outlineStyle, shadow: getComputedStyle(el).boxShadow };"),
    { screenshot: path.join(out, "06-resizer-focus-1440-light.png") },
  );
  const stepsFile = path.join(scratch, "steps.json");
  fs.writeFileSync(stepsFile, JSON.stringify(steps), { mode: 0o600 });
  const serverSide = (async () => {
    const marker = path.join(out, "01-rows-1440-light.png");
    const started = Date.now();
    while (!fs.existsSync(marker) && Date.now() - started < 5 * 60_000) await sleep(200);
    await sleep(500);
    await withT3Script(t3(), (client) => client.send(beta.threadId, "/think a second hello"));
  })();
  const stdout = await new Promise<string>((resolve) => {
    const child = spawn(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--steps", stepsFile, "--timeout", "120000"], { stdio: ["ignore", "pipe", "inherit"] });
    let text = "";
    child.stdout.on("data", (chunk) => (text += chunk));
    child.on("close", () => resolve(text));
  });
  await serverSide;
  let report: { readonly evals?: ReadonlyArray<string>; readonly error?: string; readonly pageErrors?: ReadonlyArray<string> } = {};
  try {
    report = JSON.parse(stdout);
  } catch {
    report = { error: `unreadable browser report: ${stdout.slice(0, 400)}` };
  }
  check("the browser run finished", !report.error, report.error);
  const seen = new Map(
    (report.evals ?? [])
      .filter((value) => value !== "noop")
      .map((value) => {
        const parsed = JSON.parse(value) as { label: string; value: unknown };
        return [parsed.label, parsed.value] as const;
      }),
  );
  fs.writeFileSync(path.join(out, "seen.json"), JSON.stringify(Object.fromEntries(seen), null, 2));
  type Row = { status: string | null; unread: boolean; dot: string | null; text: string | null };
  const alphaRow = seen.get("alpha") as Row | undefined;
  check("Q-08 a failed turn while you were elsewhere marks the row (failed and unread)", alphaRow?.status === "error" && alphaRow.unread === true, alphaRow);
  check("Q-08 …in plain words, never the provider's error", /Something went wrong|Couldn't reply/.test(alphaRow?.text ?? "") && !/Fake agent|scripted failure/i.test(alphaRow?.text ?? ""), alphaRow);
  const betaRow = seen.get("beta") as Row | undefined;
  check("Q-22 the open Bot's row says its reply once the run is over, not \"Waiting on results\"", betaRow?.status === "idle" && /Hello Beta/.test(betaRow?.text ?? "") && !/Waiting on results/.test(betaRow?.text ?? ""), betaRow);
  const samples = (seen.get("beta-samples") as Array<{ t: number; row: string | null; status: string | null; replied: boolean }> | undefined) ?? [];
  const afterReply = samples.filter((sample) => sample.replied);
  check("Q-22 …and while a reply lands in the open chat, the row never says \"Waiting on results\" once the reply is in the feed", afterReply.length > 0 && afterReply.every((sample) => !/Waiting on results/.test(sample.row ?? "")), { replied: afterReply.length, waiting: afterReply.filter((sample) => /Waiting on results/.test(sample.row ?? "")).slice(0, 3), last: samples.at(-1) });
  const gammaRow = seen.get("gamma") as Row | undefined;
  check("Q-31 after a restart cut a reply, the row never previews the server's prompt for the model", !/Continue where you left off|cut short/.test(gammaRow?.text ?? "") && (gammaRow?.text ?? "").length > "Gamma".length, gammaRow);
  const gammaChat = (seen.get("gamma-chat") as string | null | undefined) ?? "";
  check("Q-31 …nor does the chat show it as a message", gammaChat !== "" && !/Continue where you left off/.test(gammaChat), gammaChat.slice(0, 400));
  const deltaRow = seen.get("delta") as Row | undefined;
  check("Q-31 the routine's row names no other product", (deltaRow?.text ?? "") !== "" && !FOREIGN.test(deltaRow?.text ?? ""), deltaRow);
  const deltaChat = (seen.get("delta-chat") as string | null | undefined) ?? "";
  check("Q-31 the routine's chat shows no line the server wrote for the model, and names no other product", deltaChat !== "" && !FOREIGN.test(deltaChat) && !/scheduled task|sent this prompt/i.test(deltaChat), deltaChat.slice(0, 600));
  check("Q-31 a model-switch chip, if any, never says \"Pi default\"", !/Pi default/.test(deltaChat), deltaChat.slice(0, 600));
  const results = (seen.get("search") as Array<string> | undefined) ?? [];
  const echoResults = results.filter((text) => text.includes("Echo"));
  check("Q-09 search for the intro's words finds Echo's hello", echoResults.length > 0, results);
  check("Q-09 …never the hidden intro as your message", echoResults.every((text) => !/You:|This message is from OpenBots|\[open-bots intro\]/.test(text)), echoResults);
  const chatTitle = seen.get("title-chat") as string | undefined;
  check("Q-14 the tab title names the Bot on a chat (\"Beta · OpenBots\", a count before it at most)", /^(\(\d+\+?\) )?Beta · OpenBots$/.test(chatTitle ?? ""), chatTitle);
  const settingsTitle = seen.get("title-settings") as string | undefined;
  check("Q-14 …and \"Settings · OpenBots\" in Settings", /^(\(\d+\+?\) )?Settings · OpenBots$/.test(settingsTitle ?? ""), settingsTitle);
  const missing = seen.get("missing") as { ms: number; polledMs: number; text: string | null; home: string | null; phases?: unknown } | undefined;
  // What the page waits on: the server's archived list, the read it asks for (timed here, three times on one connection).
  const archiveReadsMs = await withRoutinesSession(t3(), async (client) => {
    const times: Array<number> = [];
    for (let index = 0; index < 3; index += 1) {
      const started = performance.now();
      await client.archivedThreadIds(beta.projectId);
      times.push(Math.round(performance.now() - started));
    }
    return times;
  }).catch((error: unknown) => `unread: ${error instanceof Error ? error.message : String(error)}`);
  say(`Q-11 timing: ${JSON.stringify({ fromLoad: missing?.ms ?? null, ...(missing?.phases as object | undefined), archiveReadsMs, hostLoad: os.loadavg()[0]!.toFixed(1), hostCores: os.cpus().length })}`);
  check("Q-11 a chat that does not exist says so within 3 s of the page loading", missing !== undefined && missing.ms <= 3_000 && /isn't|missing|deleted/i.test(missing.text ?? ""), missing);
  check("Q-11 …and offers the Bot's home chat", missing?.home === "/bots/beta" && /home chat/i.test(missing?.text ?? ""), missing);
  const ring = seen.get("ring") as { tabIndex: number; focused: boolean; focusVisible: boolean; background: string; width: string; outline: string; shadow: string } | null | undefined;
  const clear = (colour: string | undefined) => colour === undefined || /^transparent$|rgba\([^)]*,\s*0\)$|\/ 0\)$/.test(colour.trim());
  const visibleRing = ring != null && ring.focused && ring.focusVisible && (!clear(ring.background) || ring.outline !== "none" || ring.shadow !== "none");
  check("Q-23 the sidebar resizer shows a ring when Tab lands on it, or Tab never lands on it", ring != null && (ring.tabIndex < 0 || visibleRing), ring);
  say(`screenshots in ${out}`);
} catch (error) {
  exitCode = 1;
  check("the run", false, String((error as Error)?.stack ?? error));
} finally {
  try {
    openbots("stop");
  } catch {
    // already stopped
  }
  if (!values.keep) removeState(scratch);
}
const failed = checks.filter((entry) => !entry.ok).length;
say(JSON.stringify({ checks: checks.length, failed }));
process.exit(failed > 0 || exitCode !== 0 ? 1 : 0);
