#!/usr/bin/env node
// A Bot made from an older version of its template takes the newer one on the owner's tap, end to
// end, with no model call (bot-kit bots/templateUpdate.ts, bot-web features/details/TemplateUpdate.tsx).
// The run starts a PRIVATE, throwaway T3 (this checkout's launcher, a scratch state dir, T3 on
// --t3-port, its control API on --control-port; the shared server on :4773 is never touched),
// registers this checkout's fake agent and makes one Chief of Staff on it the way an older OpenBots
// did: the soul, rules and morning-brief prompt from before the prompt rewrite
// (packages/bot-kit/src/bots/fixtures/chief-of-staff.r2.json), no recorded template revision. Then:
//
//   A. its session reads the old soul (`/persona`, the fake agent's reply with what it loaded);
//   B. bot-web (this checkout's production build on --web-port, headless; build it first:
//      `node scripts/ws.mjs build @open-bots/bot-web`): the panel's Details tab has the line
//      "A newer version of this Bot's template is available"; Review lists who it is, its rules and
//      the routine, all ticked; Update;
//   C. bot.json, SOUL.md and AGENTS.md hold the newer text, the routine's prompt is the newer one,
//      BotState records the newest revision, and the Bot's NEXT turn reads the new soul;
//   D. Undo (the line's, after the toast) puts bot.json, SOUL.md and AGENTS.md back byte for byte
//      and the routine's old prompt, and the line offers the update again;
//   then stops the private server and the preview server (by the pids it started) and deletes the
//   scratch state.
//
//   node scripts/qa/template-update-e2e.ts [--t3-port 4797 --control-port 4798 --web-port 5197] [--shots DIR] [--keep]
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { botStateJson, draftFromTemplate, newBotState, planNewBot } from "../../packages/bot-kit/src/bots/plan.ts";
import { currentTemplateRevision } from "../../packages/bot-kit/src/bots/templateHistory.ts";
import { findTemplate, type BotTemplate } from "../../packages/bot-kit/src/bots/templates.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4797" },
    "control-port": { type: "string", default: "4798" },
    "web-port": { type: "string", default: "5197" },
    shots: { type: "string" },
    keep: { type: "boolean", default: false },
  },
});
const ports = [values["t3-port"]!, values["control-port"]!, values["web-port"]!];
for (const port of ports) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's T3; 4773/4779/5174 the shared dev server)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");

const OLD = JSON.parse(fs.readFileSync(path.join(repo, "packages/bot-kit/src/bots/fixtures/chief-of-staff.r2.json"), "utf8")) as {
  soul: string;
  rules: string;
  routines: Record<string, string>;
};
const CHIEF = findTemplate("chief-of-staff")!;
const NEW_SOUL = CHIEF.persona.soul.trim();
const NEW_BRIEF = CHIEF.starterRoutines.find((routine) => routine.id === "morning-brief")!.prompt;
const oldFirstLine = OLD.soul.split("\n")[0]!;
const newFirstLine = NEW_SOUL.split("\n")[0]!;

const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail).slice(0, 600)}`}`);
};

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "tpl-update-"));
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

// ---- browser steps (scripts/qa/browser.mjs) --------------------------------------------------
type Step = Record<string, unknown>;
const q = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`;
const probe = (name: string, expression: string): Step => ({ eval: `(async () => JSON.stringify({ name: ${JSON.stringify(name)}, value: await (${expression}) }))()` });
const until = (name: string, expression: string, ms = 25_000): Step => ({
  eval: `new Promise((resolve) => { const t0 = Date.now(); const tick = () => { let v; try { v = (${expression}); } catch { v = false; } if (v || Date.now() - t0 > ${ms}) resolve(JSON.stringify({ name: ${JSON.stringify(name)}, value: v || false })); else setTimeout(tick, 150); }; tick(); })`,
});
interface Report {
  readonly evals: ReadonlyArray<unknown>;
  readonly error?: string;
}
function browse(name: string, steps: ReadonlyArray<Step>, size = { width: 1440, height: 900 }): Map<string, unknown> {
  const file = path.join(scratch, `${name}.steps.json`);
  fs.writeFileSync(file, JSON.stringify(steps), { mode: 0o600 });
  let report: Report;
  try {
    report = JSON.parse(
      execFileSync(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--url", "about:blank", "--width", String(size.width), "--height", String(size.height), "--steps", file, "--timeout", "30000"], {
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
      }),
    ) as Report;
  } catch (error) {
    const stdout = (error as { stdout?: string }).stdout;
    report = stdout ? (JSON.parse(stdout) as Report) : { evals: [], error: String(error) };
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
const paired = (): ReadonlyArray<Step> => [{ goto: pairLink() }, { waitFor: "[data-testid=app-shell]" }, { sleep: 2_500 }];

/** Every process under `pid`, deepest first (ps by parent pid). */
function descendants(pid: number): Array<number> {
  let children: Array<number> = [];
  try {
    children = execFileSync("ps", ["-o", "pid=", "--ppid", String(pid)], { encoding: "utf8" }).split("\n").map((line) => Number(line.trim())).filter((child) => child > 0);
  } catch {
    // none
  }
  return children.flatMap((child) => [...descendants(child), child]);
}
const stop = (pid: number) => {
  try {
    process.kill(pid, "SIGTERM");
  } catch {
    // already gone
  }
};

let vite: ChildProcess | null = null;
let started = false;
let exitCode = 0;
try {
  // ---- setup: a Chief of Staff as an older OpenBots made it ----------------------------------------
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
  const older: BotTemplate = {
    ...CHIEF,
    persona: { ...CHIEF.persona, soul: OLD.soul, rules: OLD.rules },
    // One routine is enough to show a prompt moving (the others are the same path).
    starterRoutines: CHIEF.starterRoutines.filter((routine) => routine.id === "morning-brief").map((routine) => ({ ...routine, prompt: OLD.routines[routine.id]! })),
  };
  const draft = draftFromTemplate(older, { model: MODEL, avatar: older.avatar });
  const plan = planNewBot({ draft, template: older, context: { root: listing.value.root, taken: listing.value.taken, now, createdWith: "OpenBots qa template-update" } });
  const folder = await control.createBotFolder(plan.slug);
  if (!folder.ok) throw new Error(`Bot folder: ${folder.error}`);
  const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot: plan.workspaceRoot, title: plan.spec.name }));
  for (const [relativePath, contents] of Object.entries(plan.files)) await withT3Script(t3(), (client) => client.writeFile(plan.workspaceRoot, relativePath, contents));
  const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: plan.spec.name, model: MODEL, runtimeMode: "approval-required" }));
  await withT3Script(t3(), (client) => client.pinThread(threadId));
  const routine = plan.routines[0]!;
  const task = await withT3Script(t3(), (client) =>
    client.upsertRoutine({ title: routine.title, prompt: routine.prompt, enabled: false, schedule: routine.schedule, projectId: projectId as never, threadId: threadId as never, model: MODEL }),
  );
  const made = botStateJson(newBotState({ plan, environmentId, projectId, homeThreadId: threadId, routineTasks: { [routine.key]: task.id }, now })) as { install: Record<string, unknown> };
  // Made before the revision was recorded.
  delete made.install["templateRevision"];
  const stored = await control.putBotState(plan.slug, made, { create: true });
  check("the older Bot exists (folder, project, pinned home thread, a paused routine, BotState with no revision)", stored.ok, stored.ok ? undefined : stored.error);
  const slug = plan.slug;
  const file = (name: string) => fs.readFileSync(path.join(plan.workspaceRoot, name), "utf8");
  const before = { "bot.json": file("bot.json"), "SOUL.md": file("SOUL.md"), "AGENTS.md": file("AGENTS.md") };
  const taskPrompt = async () => (await withT3Script(t3(), (client) => client.listScheduledTasks)).find((candidate) => candidate.id === task.id)?.prompt ?? null;

  // ---- A. its session reads the old soul ---------------------------------------------------------------
  const first = await ask(threadId, "/persona");
  check("A1 its session read the soul from before the rewrite", first.includes(oldFirstLine) && !first.includes(newFirstLine), first.slice(0, 300));

  // ---- bot-web -------------------------------------------------------------------------------------------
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

  // ---- B. the line, Review, Update ---------------------------------------------------------------------
  const details = `${web}/bots/${slug}/edit?section=model`;
  const b = browse("update", [
    ...paired(),
    { goto: details },
    until("b.line", `${q("[data-testid=template-update-line]")}?.textContent ?? false`, 30_000),
    { sleep: 400 },
    ...shoot("1-line-1440"),
    { click: "[data-testid=template-update-review]" },
    until("b.review", `${q("[data-testid=template-review]")} !== null`),
    probe("b.parts", `[...document.querySelectorAll('[data-testid=template-part]')].map((el) => [el.dataset.part, el.querySelector('[data-testid=template-part-check]')?.getAttribute('aria-checked')])`),
    { click: "[data-testid=template-part][data-part=soul] [data-testid=template-part-show]" },
    { sleep: 500 },
    probe("b.before", `${q("[data-testid=template-part][data-part=soul] [data-testid=template-part-before]")}?.textContent ?? null`),
    probe("b.after", `${q("[data-testid=template-part][data-part=soul] [data-testid=template-part-after]")}?.textContent ?? null`),
    ...shoot("2-review-1440"),
    { click: "[data-testid=template-review-update]" },
    until("b.closed", `${q("[data-testid=template-review]")} === null`, 30_000),
    until("b.undoLine", `${q("[data-testid=template-update-undo-line]")}?.textContent ?? false`, 30_000),
    { sleep: 400 },
    ...shoot("3-updated-1440"),
  ]);
  check('B1 the Details tab says "A newer version of this Bot\'s template is available"', b.get("b.line") === "A newer version of this Bot's template is availableReview", b.get("b.line"));
  check("B2 Review lists who it is, its rules and the routine, all ticked", JSON.stringify(b.get("b.parts")) === JSON.stringify([["soul", "true"], ["rules", "true"], ["routine:morning-brief", "true"]]), b.get("b.parts"));
  check("B3 …with the text now and in the newer version", b.get("b.before") === OLD.soul && b.get("b.after") === NEW_SOUL, [b.get("b.before"), b.get("b.after")].map((text) => String(text).slice(0, 80)));
  check("B4 Update closes the review and the line offers Undo", b.get("b.closed") === true && typeof b.get("b.undoLine") === "string", [b.get("b.closed"), b.get("b.undoLine")]);

  // ---- C. what changed, and the next turn --------------------------------------------------------------
  const spec = JSON.parse(file("bot.json")) as { persona: { soul: string; rules: string }; starterRoutines: Array<{ id: string; prompt: string }> };
  check("C1 bot.json has the newer soul and rules", spec.persona.soul === NEW_SOUL && spec.persona.rules === CHIEF.persona.rules.trim());
  check("C1 …and the routine's newer prompt", spec.starterRoutines.find((entry) => entry.id === "morning-brief")?.prompt === NEW_BRIEF);
  check("C2 SOUL.md and AGENTS.md hold the newer text", file("SOUL.md").includes(newFirstLine) && file("AGENTS.md").includes(CHIEF.persona.rules.split("\n")[2]!));
  check("C3 the routine runs the newer prompt", (await taskPrompt()) === NEW_BRIEF);
  const state = await control.botState(slug);
  const install = state.ok ? (state.value as { install: { templateRevision?: number } }).install : null;
  check("C4 BotState records the newest revision", install?.templateRevision === currentTemplateRevision("chief-of-staff"), install);
  const next = await ask(threadId, "/persona");
  check("C5 the Bot's next turn reads the newer soul", next.includes(newFirstLine) && !next.includes(oldFirstLine), next.slice(0, 300));

  // ---- D. Undo, byte for byte ---------------------------------------------------------------------------
  const d = browse(
    "undo",
    [
      ...paired(),
      { goto: details },
      until("d.undoLine", `${q("[data-testid=template-update-undo]")} !== null`, 30_000),
      ...shoot("4-undo-390"),
      { click: "[data-testid=template-update-undo]" },
      until("d.offerAgain", `${q("[data-testid=template-update-line]")}?.textContent ?? false`, 30_000),
    ],
    { width: 390, height: 844 },
  );
  check("D1 Undo is on the line, and the line offers the update again after it", d.get("d.undoLine") === true && typeof d.get("d.offerAgain") === "string", [d.get("d.undoLine"), d.get("d.offerAgain")]);
  for (const [name, contents] of Object.entries(before)) check(`D2 ${name} is back byte for byte`, file(name) === contents);
  check("D3 the routine runs its old prompt again", (await taskPrompt()) === OLD.routines["morning-brief"]);
  const back = await control.botState(slug);
  const backInstall = back.ok ? (back.value as { install: { templateRevision?: number }; templateUpdate?: unknown }) : null;
  check("D4 BotState has no revision and no update record again", backInstall !== null && backInstall.install.templateRevision === undefined && backInstall.templateUpdate === undefined, backInstall?.install);
  const after = await ask(threadId, "/persona");
  check("D5 the next turn reads the old soul again", after.includes(oldFirstLine), after.slice(0, 300));
} catch (error) {
  say(`FAIL ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  exitCode = 1;
} finally {
  // The preview server and what it started, each by its own pid (children first), never a group.
  if (vite?.pid !== undefined) for (const pid of [...descendants(vite.pid), vite.pid]) stop(pid);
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
