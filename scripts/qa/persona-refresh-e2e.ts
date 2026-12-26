#!/usr/bin/env node
// A persona or memory edit reaches the Bot's NEXT turn (real-Claude QA RC-02), end to end, with
// no model call. Claude loads CLAUDE.md and the files it imports when a session starts and T3
// keeps the session alive between turns; this checkout's fake agent behaves the same way (it reads
// them once per ACP session, `/persona` replies with what it read). The run starts a PRIVATE,
// throwaway T3 (this checkout's launcher, a scratch state dir, T3 on --t3-port, its control API on
// --control-port, the shared server on :4773 is never touched), registers this checkout's fake
// agent there and makes one Bot on it, then:
//
//   A. the mechanism (adapter script client): a new rule written to AGENTS.md with no restart is
//      NOT seen by the next turn (the bug, reproduced); `restartIdleSession` restarts the quiet
//      thread and the next turn sees it; a busy thread is left alone ("busy") and restarts once
//      its run is over;
//   B. bot-web (this checkout's production build, served by `vp preview` on --web-port, in a
//      headless browser; `node scripts/ws.mjs build @open-bots/bot-web` first): the edit form's Save
//      ("Saved · applies from its next turn") → the next turn follows the new rule;
//   C. Save while the Bot is busy ("Saved · applies once it finishes what it's doing"): the
//      browser keeps a pending restart, restarts the session as soon as the run is over, and the
//      next turn follows the rule;
//   D. the memory page: a MEMORY.md save ("Saved · applies from its next turn") → the next turn
//      has the new memory line;
//   E. …and a save of a note MEMORY.md imports (`@memory/notes.md`, which a session loads too)
//      → the next turn has the new note;
//   then stops the private server and the preview server (by the pids it started) and deletes the
//   scratch state.
//
//   node scripts/qa/persona-refresh-e2e.ts [--t3-port 4787 --control-port 4788 --web-port 5187] [--shots DIR] [--keep]
//
// About 3 minutes (the first private start copies T3's runtime into the scratch dir).
import "../lib/privateHome.mjs";

import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { botStateJson, draftFromTemplate, newBotState, planNewBot } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { removeState } from "./removeState.mjs";
import { signalGroup } from "../lib/ownProcesses.mjs";
import { onInterrupt } from "../lib/onInterrupt.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4787" },
    "control-port": { type: "string", default: "4788" },
    "web-port": { type: "string", default: "5187" },
    shots: { type: "string" },
    keep: { type: "boolean", default: false },
  },
});
const ports = [values["t3-port"]!, values["control-port"]!, values["web-port"]!];
for (const port of ports) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's T3; 4773/4779/5174 the shared dev server)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");

const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail).slice(0, 600)}`}`);
};

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "persona-refresh-state-"));
const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
const web = `http://127.0.0.1:${values["web-port"]}`;
const env = {
  ...process.env,
  OPEN_BOTS_DEV: "1",
  OPEN_BOTS_DEV_DIR: scratch,
  OPEN_BOTS_SERVER_PORT: values["t3-port"]!,
  OPEN_BOTS_CONTROL_PORT: values["control-port"]!,
  OPEN_BOTS_WEB_PORT: values["web-port"]!,
};
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const SCOPES = ["orchestration:read", "orchestration:operate", "filesystem:read", "filesystem:write", "providers:manage"];
const token = () => (JSON.parse(openbots("token", "--json", ...SCOPES.flatMap((scope) => ["--scope", scope]))) as { token: string }).token;
let bearer: string | null = null;
const t3 = () => ({ url: t3Url, token: (bearer ??= token()) });
const instance = `fake-wt-${createHash("sha256").update(repo).digest("hex").slice(0, 8)}`;
const MODEL = { instanceId: instance, model: "default" };

const RULE_A = "- Mention the word ALPHA once.";
const RULE_B = "- End every reply with the word: Cheers.";
const RULE_C = "- Sign every reply as Gamma.";
const MEMORY_LINE = "- The owner's dog is called Biscuit.";

/** Sends `text` and returns the assistant's reply to it once the run is over. */
async function ask(threadId: string, text: string, timeoutMs = 45_000): Promise<string> {
  const messageId = await withT3Script(t3(), (client) => client.send(threadId, text));
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const view = await withT3Script(t3(), (client) => client.thread(threadId));
    const at = view.messages.findIndex((message) => message.id === messageId);
    if (at !== -1 && !view.running) {
      const reply = view.messages
        .slice(at + 1)
        .filter((message) => message.role === "assistant")
        .map((message) => message.text)
        .join("\n");
      if (reply) return reply;
    }
    await sleep(400);
  }
  throw new Error(`no reply to ${text.slice(0, 40)} within ${timeoutMs} ms`);
}
const waitIdle = async (threadId: string, timeoutMs = 90_000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!(await withT3Script(t3(), (client) => client.thread(threadId))).running) return true;
    await sleep(500);
  }
  return false;
};
const liveSessions = async (threadId: string) => (await withT3Script(t3(), (client) => client.threadProjectionJson(threadId)) as { providerSessions: ReadonlyArray<unknown> }).providerSessions.length;
const longRun = (ms: number) => `/script ${JSON.stringify({ steps: [{ say: "Working on it." }, { wait: ms }, { say: "Done." }] })}`;

// ---- browser steps (scripts/qa/browser.mjs) --------------------------------------------------
type Step = Record<string, unknown>;
const q = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`;
const probe = (name: string, expression: string): Step => ({ eval: `(async () => JSON.stringify({ name: ${JSON.stringify(name)}, value: await (${expression}) }))()` });
const until = (name: string, expression: string, ms = 25_000): Step => ({
  eval: `new Promise((resolve) => { const t0 = Date.now(); const tick = () => { let v; try { v = (${expression}); } catch { v = false; } if (v || Date.now() - t0 > ${ms}) resolve(JSON.stringify({ name: ${JSON.stringify(name)}, value: v || false })); else setTimeout(tick, 150); }; tick(); })`,
});
const pending = `JSON.parse(localStorage.getItem('openbots.sessionRestarts.v1') || '[]').length`;
const select = (selector: string): Step => ({ eval: `(() => { const el = ${q(selector)}; el.focus(); el.select(); return true; })()` });

interface Report {
  readonly evals: ReadonlyArray<unknown>;
  readonly screenshots: ReadonlyArray<string>;
  readonly error?: string;
}
function browse(name: string, steps: ReadonlyArray<Step>): Map<string, unknown> {
  const file = path.join(scratch, `${name}.steps.json`);
  fs.writeFileSync(file, JSON.stringify(steps), { mode: 0o600 });
  let report: Report;
  try {
    report = JSON.parse(execFileSync(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--url", "about:blank", "--steps", file, "--timeout", "30000"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })) as Report;
  } catch (error) {
    const stdout = (error as { stdout?: string }).stdout;
    report = stdout ? (JSON.parse(stdout) as Report) : { evals: [], screenshots: [], error: String(error) };
  }
  check(`browser run "${name}" finished`, report.error === undefined, report.error);
  const seen = new Map<string, unknown>();
  for (const value of report.evals) {
    if (typeof value !== "string" || !value.startsWith('{"name"')) continue;
    const parsed = JSON.parse(value) as { name: string; value: unknown };
    seen.set(parsed.name, parsed.value);
  }
  return seen;
}
const pairLink = () => {
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  return link;
};
const shots = values.shots ? path.resolve(values.shots) : null;
const theme = (dark: boolean): Step => ({ eval: `document.documentElement.classList.toggle('dark', ${dark}), 'noop'` });
const shoot = (name: string): ReadonlyArray<Step> =>
  shots === null ? [] : [{ screenshot: path.join(shots, `${name}-light.png`) }, theme(true), { sleep: 300 }, { screenshot: path.join(shots, `${name}-dark.png`) }, theme(false)];

/** Edits the rules field on the Bot panel's Instructions sub-page (D78: the old edit page is the panel) and saves; reports the Saved line. */
const saveRules = (slug: string, rules: string, label: string): ReadonlyArray<Step> => [
  { goto: `${web}/bots/${slug}/edit?section=instructions` },
  { waitFor: "[data-testid=bot-rules]" },
  { sleep: 600 },
  select("[data-testid=bot-rules]"),
  { type: ["[data-testid=bot-rules]", rules] },
  { sleep: 200 },
  { click: "[data-testid=save-bot]" },
  until(`${label}.saved`, `${q("[data-testid=saved]")}?.textContent ?? false`),
  probe(`${label}.restart`, `${q("[data-testid=saved]")}?.dataset.restart ?? null`),
  probe(`${label}.hint`, `[...document.querySelectorAll('p, span, div')].map((el) => el.textContent).find((text) => text?.startsWith('Standing orders and red lines')) ?? null`),
  probe(`${label}.everyTurn`, `/every turn/i.test(document.querySelector('[data-testid=bot-form]')?.textContent ?? '')`),
];

let vite: ChildProcess | null = null;
let started = false;
onInterrupt(() => {
  if (vite !== null) signalGroup(vite);
  if (started) openbots("stop");
});
let exitCode = 0;
try {
  // ---- setup -------------------------------------------------------------------------------------
  say(`private T3 on :${values["t3-port"]} (state ${scratch})`);
  openbots("start", "--no-web", "--port", values["t3-port"]!, "--control-port", values["control-port"]!);
  started = true;
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  await withT3Script(t3(), (client) =>
    client.upsertLocalAcpInstance({
      instanceId: instance,
      displayName: "Fake agent (this checkout)",
      commandPath: process.execPath,
      commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")],
      environment: { OPEN_BOTS_FAKE_CHUNK_DELAY_MS: "5" },
    }),
  );
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);
  const now = new Date().toISOString();
  const draft = { ...draftFromTemplate(undefined, { model: MODEL, avatar: { shape: "circle", color: "#4b9cf5" } }), name: "Persona QA", description: "Checks that edits reach the next turn.", rules: "- Be brief." };
  const plan = planNewBot({ draft, context: { root: listing.value.root, taken: listing.value.taken, now, createdWith: "OpenBots qa persona-refresh" } });
  const folder = await control.createBotFolder(plan.slug);
  if (!folder.ok) throw new Error(`Bot folder: ${folder.error}`);
  const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot: plan.workspaceRoot, title: plan.spec.name }));
  for (const [relativePath, contents] of Object.entries(plan.files)) await withT3Script(t3(), (client) => client.writeFile(plan.workspaceRoot, relativePath, contents));
  const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: plan.spec.name, model: MODEL, runtimeMode: "approval-required" }));
  await withT3Script(t3(), (client) => client.pinThread(threadId));
  const state = newBotState({ plan, environmentId, projectId, homeThreadId: threadId, routineTasks: {}, now });
  const stored = await control.putBotState(plan.slug, botStateJson(state), { create: true });
  check("the Bot exists (folder, project, pinned home thread, BotState)", stored.ok, stored.ok ? undefined : stored.error);
  const slug = plan.slug;
  const agentsMd = () => fs.readFileSync(path.join(plan.workspaceRoot, "AGENTS.md"), "utf8");

  // ---- A. the mechanism ----------------------------------------------------------------------------
  const first = await ask(threadId, "/persona");
  check("A1 the session read AGENTS.md when it started", first.includes("- Be brief.") && !first.includes(RULE_A), first.slice(0, 300));
  await withT3Script(t3(), (client) => client.writeFile(plan.workspaceRoot, "AGENTS.md", agentsMd().replace("- Be brief.", `- Be brief.\n${RULE_A}`)));
  const stale = await ask(threadId, "/persona");
  check("A2 without a restart the next turn still has the old rules (the bug, reproduced)", !stale.includes(RULE_A), stale.slice(0, 300));
  const restarted = await withT3Script(t3(), (client) => client.restartIdleSession(threadId));
  check("A3 restartIdleSession restarts the quiet thread", restarted === "restarted", restarted);
  check("A3 …and T3 has no live session for it now", (await liveSessions(threadId)) === 0);
  const fresh = await ask(threadId, "/persona");
  check("A4 the next turn starts a new session that has the new rule", fresh.includes(RULE_A), fresh.slice(0, 300));
  await withT3Script(t3(), (client) => client.send(threadId, longRun(6_000)));
  await sleep(1_500);
  const busy = await withT3Script(t3(), (client) => client.restartIdleSession(threadId));
  check("A5 a busy thread is left alone", busy === "busy", busy);
  check("A5 …its run keeps going", (await withT3Script(t3(), (client) => client.thread(threadId))).running === true);
  check("A5 …and finishes normally", await waitIdle(threadId));
  const view = await withT3Script(t3(), (client) => client.thread(threadId));
  check("A5 …with its whole reply", view.runStatus === "completed" && view.assistantText.includes("Done."), view.runStatus);
  check("A6 once quiet it restarts", (await withT3Script(t3(), (client) => client.restartIdleSession(threadId))) === "restarted");
  check("A6 a thread with no live session has nothing to restart", (await withT3Script(t3(), (client) => client.restartIdleSession(threadId))) === "none");

  // ---- bot-web -------------------------------------------------------------------------------------
  // The built bundle, not Vite's dev server: minified CSS and production code paths (B1).
  const viteLog = fs.openSync(path.join(scratch, "vite.log"), "a");
  vite = spawn(process.execPath, [path.join(repo, "scripts/ws.mjs"), "preview", "@open-bots/bot-web", "--", "--bypass-lock"], {
    cwd: repo,
    env: { ...env, OPEN_BOTS_DEFAULT_SERVER_URL: t3Url },
    detached: true,
    stdio: ["ignore", viteLog, viteLog],
  });
  say(`bot-web (this checkout) on ${web}, pid ${vite.pid}`);
  const viteDeadline = Date.now() + 120_000;
  while (Date.now() < viteDeadline) {
    try {
      if ((await fetch(web)).ok) break;
    } catch {
      // not up yet
    }
    await sleep(1_000);
  }
  const paired = (): ReadonlyArray<Step> => [{ goto: pairLink() }, { waitFor: "[data-testid=app-shell]" }, { sleep: 2_500 }];

  // ---- B. the edit form while the Bot is quiet ---------------------------------------------------------
  // A live session that read the old files (else a save has nothing to restart and proves nothing).
  await ask(threadId, "hello");
  check("B0 the thread has a live session before the save", (await liveSessions(threadId)) > 0);
  const rulesB = `- Be brief.\n${RULE_A}\n${RULE_B}`;
  const b = browse("idle-save", [...paired(), ...saveRules(slug, rulesB, "b"), { sleep: 400 }, ...shoot("1-saved-idle"), probe("b.pending", pending)]);
  // The persona fields carry no helper line (design review r2): nothing on the form promises
  // every turn, and Save says when the change applies (the next check).
  check("B1 the form never promises every turn", b.get("b.hint") === null && b.get("b.everyTurn") === false, [b.get("b.hint"), b.get("b.everyTurn")]);
  check('B1 Save says "Saved · applies from its next turn"', b.get("b.saved") === "Saved · applies from its next turn" && b.get("b.restart") === "applied", [b.get("b.saved"), b.get("b.restart")]);
  check("B1 nothing waits in the browser", b.get("b.pending") === 0, b.get("b.pending"));
  check("B1 AGENTS.md has the new rule", agentsMd().includes(RULE_B));
  check("B1 T3 has no live session for the thread", (await liveSessions(threadId)) === 0);
  const replyB = await ask(threadId, "/persona");
  check("B2 the next turn follows the saved rule", replyB.includes(RULE_B), replyB.slice(0, 300));

  // ---- C. the edit form while the Bot is busy ----------------------------------------------------------
  await withT3Script(t3(), (client) => client.send(threadId, longRun(35_000)));
  const rulesC = `${rulesB}\n${RULE_C}`;
  const c = browse("busy-save", [
    ...paired(),
    ...saveRules(slug, rulesC, "c"),
    { sleep: 400 },
    ...shoot("2-saved-busy"),
    probe("c.pendingAtSave", pending),
    // The overlay restarts it once T3's shell says the run is over (the run lasts ~35 s).
    until("c.pendingCleared", `${pending} === 0`, 90_000),
  ]);
  check('C1 Save says "Saved · applies once it finishes what it\'s doing"', c.get("c.saved") === "Saved · applies once it finishes what it's doing" && c.get("c.restart") === "waiting", [c.get("c.saved"), c.get("c.restart")]);
  check("C1 the browser keeps one pending restart", c.get("c.pendingAtSave") === 1, c.get("c.pendingAtSave"));
  check("C2 …and restarts it once the run is over", c.get("c.pendingCleared") === true, c.get("c.pendingCleared"));
  const busyView = await withT3Script(t3(), (client) => client.thread(threadId));
  check("C2 the busy run was not interrupted", busyView.runStatus === "completed" && busyView.assistantText.includes("Done."), busyView.runStatus);
  check("C2 T3 has no live session for the thread", (await liveSessions(threadId)) === 0);
  const replyC = await ask(threadId, "/persona");
  check("C3 the next turn follows the rule saved while it was busy", replyC.includes(RULE_C), replyC.slice(0, 300));

  // ---- D. the memory page ------------------------------------------------------------------------------
  check("D0 the thread has a live session before the memory save", (await liveSessions(threadId)) > 0);
  const memory = fs.readFileSync(path.join(plan.workspaceRoot, "MEMORY.md"), "utf8");
  const d = browse("memory-save", [
    ...paired(),
    { goto: `${web}/bots/${slug}/memory` },
    { waitFor: "[data-testid=memory-file][data-path='MEMORY.md']" },
    { click: "[data-testid=memory-file][data-path='MEMORY.md']" },
    { click: "[data-testid=memory-edit]" },
    { waitFor: "[data-testid=memory-editor]" },
    select("[data-testid=memory-editor]"),
    { type: ["[data-testid=memory-editor]", `${memory.trimEnd()}\n\n${MEMORY_LINE}\n`] },
    { sleep: 200 },
    { click: "[data-testid=memory-save]" },
    until("d.message", `${q("[data-testid=memory-message]")}?.textContent ?? false`),
    { sleep: 400 },
    ...shoot("3-memory-saved"),
  ]);
  check('D1 the memory save says "Saved · applies from its next turn"', d.get("d.message") === "Saved · applies from its next turn", d.get("d.message"));
  const replyD = await ask(threadId, "/persona");
  check("D2 the next turn has the new memory line", replyD.includes(MEMORY_LINE), replyD.slice(0, 300));

  // ---- E. a note MEMORY.md imports ---------------------------------------------------------------------
  const NOTE_OLD = "- The owner lives in Lisbon.";
  const NOTE_NEW = "- The owner moved to Porto.";
  const memoryNow = fs.readFileSync(path.join(plan.workspaceRoot, "MEMORY.md"), "utf8");
  await withT3Script(t3(), (client) => client.writeFile(plan.workspaceRoot, "memory/notes.md", `${NOTE_OLD}\n`));
  await withT3Script(t3(), (client) => client.writeFile(plan.workspaceRoot, "MEMORY.md", `${memoryNow.trimEnd()}\n- More in @memory/notes.md\n`));
  // A session that read the old note (the setup's own writes, restarted from here).
  await withT3Script(t3(), (client) => client.restartIdleSession(threadId));
  const before = await ask(threadId, "/persona");
  check("E0 the session loaded the imported note", before.includes("### memory/notes.md") && before.includes(NOTE_OLD), before.slice(-300));
  const e = browse("note-save", [
    ...paired(),
    { goto: `${web}/bots/${slug}/memory` },
    { waitFor: "[data-testid=memory-file][data-path='memory/notes.md']" },
    { click: "[data-testid=memory-file][data-path='memory/notes.md']" },
    { waitFor: "[data-testid=memory-view][data-path='memory/notes.md']" },
    { click: "[data-testid=memory-edit]" },
    { waitFor: "[data-testid=memory-editor]" },
    select("[data-testid=memory-editor]"),
    { type: ["[data-testid=memory-editor]", `${NOTE_NEW}\n`] },
    { sleep: 200 },
    { click: "[data-testid=memory-save]" },
    until("e.message", `${q("[data-testid=memory-message]")}?.textContent ?? false`),
  ]);
  check('E1 the note\'s save says "Saved · applies from its next turn"', e.get("e.message") === "Saved · applies from its next turn", e.get("e.message"));
  const replyE = await ask(threadId, "/persona");
  check("E2 the next turn has the new note", replyE.includes(NOTE_NEW) && !replyE.includes(NOTE_OLD), replyE.slice(-300));
} catch (error) {
  say(`FAIL ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  exitCode = 1;
} finally {
  if (vite !== null) signalGroup(vite);
  if (started) {
    try {
      openbots("stop");
    } catch (error) {
      say(`could not stop the private server: ${String(error)}`);
    }
  }
  if (values.keep) say(`kept ${scratch}`);
  else removeState(scratch);
}
const failed = checks.filter((entry) => !entry.ok);
say(`\n${checks.length - failed.length}/${checks.length} checks passed${shots ? `; screenshots in ${shots}` : ""}`);
process.exit(exitCode !== 0 || failed.length > 0 ? 1 : 0);
