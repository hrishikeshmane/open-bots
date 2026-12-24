#!/usr/bin/env node
// The real-Claude QA round 1 lifecycle fixes end to end, on a PRIVATE throwaway T3 (this
// checkout's launcher, a scratch state dir, T3 on --t3-port, its control API on --control-port,
// this checkout's built web app on --web-port, this checkout's fake agent as `fake`), never the shared :4773:
//
//   RC-12  after `openbots restart`, the bots provider info has no "does not answer as T3"
//          problem, and the startup check records a good probe once T3 is up;
//   RC-17  a new Bot opens on OpenBots' own hello (no intro turn, D54). A Bot made before the hello
//          got an intro TURN (BotState.intro "sent"); this run makes one so (the turn sent with its
//          fixed ids, a slow fake reply), and a restart cuts that turn off: the chat offers Restart
//          intro (attempt 2), which starts a second intro turn (its own ids) that asks nothing and
//          says the Bot's hello; then the offer is gone for good;
//   RC-09  with Claude transcripts planted for its folder (the fake agent writes none) and T3's
//          provider log of its chat, the delete dialog names them and what stays; Delete removes
//          them (and only them: a session of <projects>/lifecycle/qa, which Claude files under the
//          same project dir, stays with that dir's memory/), and T3 keeps the soft-deleted chat in its database (the dialog's
//          "Kept" line). Whether T3 writes its log again after the delete is reported.
//
//   node scripts/ws.mjs build @open-bots/bot-web                              # the production build (B1)
//   node scripts/qa/lifecycle-cleanup-e2e.ts [--web-port 5211 --t3-port 4811 --control-port 4812] [--shots DIR] [--keep]
//
// About 2 minutes. Stops the private server and deletes its state at the end (--keep leaves it).
import "../lib/privateHome.mjs";

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { INTRO_HELLO_END, INTRO_MARKER, introIds } from "../../packages/bot-kit/src/bots/intro.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { seedSandboxTools } from "../lib/privateStack.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5211" },
    "t3-port": { type: "string", default: "4811" },
    "control-port": { type: "string", default: "4812" },
    shots: { type: "string" },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's T3; 4773/4779/5174 the shared server)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");
const web = `http://127.0.0.1:${values["web-port"]}`;
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-lifecycle-e2e-")));
// A host without a system bwrap: the scratch stack gets the sandbox tools, as an install has them.
seedSandboxTools(scratch);
const env = {
  ...process.env,
  OPEN_BOTS_DEV: "1",
  OPEN_BOTS_DEV_DIR: scratch,
  OPEN_BOTS_SERVER_PORT: values["t3-port"]!,
  OPEN_BOTS_CONTROL_PORT: values["control-port"]!,
  OPEN_BOTS_WEB_PORT: values["web-port"]!,
};
delete (env as Record<string, string | undefined>).OPEN_BOTS_T3_HOME;
delete (env as Record<string, string | undefined>).OPEN_BOTS_SERVER_HOME;
delete (env as Record<string, string | undefined>).OPEN_BOTS_T3_PORT;
const openbots = (...args: Array<string>) =>
  execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const serverArgs = ["--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!];
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/**
 * After a blocking child (the browser, a restart): let the event loop see the sockets the server
 * closed meanwhile, or the next fetch reuses a dead keep-alive connection ("fetch failed").
 */
const settle = () => sleep(300);
let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures += 1;
  const text = detail === undefined ? "" : typeof detail === "string" ? detail : JSON.stringify(detail);
  say(`${ok ? "PASS" : "FAIL"}  ${name}${text ? `  (${text.slice(0, 300)})` : ""}`);
};
const info = (name: string, detail: unknown) => say(`INFO  ${name}  (${typeof detail === "string" ? detail : JSON.stringify(detail)})`);

// ---- browser runs --------------------------------------------------------------------------
type Step = Record<string, unknown>;
const probe = (name: string, expression: string): Step => ({ eval: `(async () => JSON.stringify({ name: ${JSON.stringify(name)}, value: await (${expression}) }))()` });
const until = (name: string, expression: string, ms = 25_000): Step => ({
  eval: `new Promise((resolve) => { const t0 = Date.now(); const tick = () => { let v; try { v = (${expression}); } catch { v = false; } if (v || Date.now() - t0 > ${ms}) resolve(JSON.stringify({ name: ${JSON.stringify(name)}, value: v || false })); else setTimeout(tick, 150); }; tick(); })`,
});
const pointer = (target: string) =>
  `(() => { const el = ${target}; if (!el) return false; const o = { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse', isPrimary: true }; for (const [C, t] of [[PointerEvent, 'pointerdown'], [MouseEvent, 'mousedown'], [PointerEvent, 'pointerup'], [MouseEvent, 'mouseup'], [MouseEvent, 'click']]) el.dispatchEvent(new C(t, o)); return true; })()`;
const q = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`;
/** A new Bot's hello: OpenBots' own two rows (FirstRun.tsx), no model turn. */
const hasHello = `document.querySelectorAll('[data-testid=first-run][data-bubble=hello], [data-testid=first-run][data-bubble=start]').length === 2`;
// The intro shows neither a bubble nor a chip (simplify-v04 change 2): its turn is the Bot's reply.
const introShown = `[...document.querySelectorAll('[data-row=user]')].some((row) => row.textContent.includes('[open-bots intro]')) || !!document.querySelector('[data-testid=event-chip][data-icon=intro]')`;
const mainText = `document.querySelector('[data-testid=main-pane]').innerText`;
const shot = (name: string): ReadonlyArray<Step> => (values.shots ? [{ sleep: 400 }, { screenshot: path.join(values.shots, `${name}.png`) }] : []);

interface Report {
  readonly evals: ReadonlyArray<unknown>;
  readonly pageErrors: ReadonlyArray<unknown>;
  readonly error?: string;
}
function browse(steps: ReadonlyArray<Step>): Map<string, unknown> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-lifecycle-steps-"));
  try {
    const file = path.join(dir, "steps.json");
    fs.writeFileSync(file, JSON.stringify(steps), { mode: 0o600 });
    let report: Report;
    try {
      report = JSON.parse(execFileSync(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--url", "about:blank", "--steps", file, "--timeout", "30000"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })) as Report;
    } catch (error) {
      const stdout = (error as { stdout?: string }).stdout;
      report = stdout ? (JSON.parse(stdout) as Report) : { evals: [], pageErrors: [], error: String(error) };
    }
    const seen = new Map<string, unknown>();
    for (const value of report.evals) {
      if (typeof value !== "string" || !value.startsWith('{"name"')) continue;
      const parsed = JSON.parse(value) as { name: string; value: unknown };
      seen.set(parsed.name, parsed.value);
    }
    check("browser run finished", report.error === undefined, report.error);
    check("no page errors", report.pageErrors.length === 0, report.pageErrors);
    return seen;
  } finally {
    removeState(dir);
  }
}
const pairing = () => {
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  return [{ goto: link }, { waitFor: "[data-testid=app-shell]" }, { sleep: 2500 }, { viewport: [1440, 900] }] as ReadonlyArray<Step>;
};

/** Claude Code 2.1.296's project dir name for a folder (launcher transcripts.mjs, checked against the native binary). */
const claudeKey = (folder: string) => folder.replace(/[^a-zA-Z0-9]/g, "-");

try {
  if (values.shots) fs.mkdirSync(values.shots, { recursive: true });
  say(`private T3 on :${values["t3-port"]}, control API :${values["control-port"]} (state ${scratch})`);
  openbots("start", ...serverArgs);
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  const t3 = (...scopes: Array<string>) => ({ url: `http://127.0.0.1:${values["t3-port"]}`, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token });
  const ensured = await control.ensureBotsProvider();
  if (!ensured.ok) throw new Error(`ensure: ${ensured.error}`);

  // ---- RC-12: a restart leaves no stale "does not answer as T3" --------------------------------
  openbots("restart", ...serverArgs);
  await settle();
  const answersAsT3 = (problems: ReadonlyArray<string>) => problems.find((problem) => problem.includes("does not answer as T3")) ?? null;
  const right = await control.botsProvider();
  check("RC-12: right after a restart, no 'does not answer as T3' problem", right.ok && answersAsT3(right.value.problems) === null, right.ok ? right.value.problems : right.error);
  const stateFile = path.join(scratch, "control", "bots-settings.state.json");
  let probed: { ok?: boolean } | null = null;
  for (let tries = 0; tries < 40 && probed?.ok !== true; tries += 1) {
    probed = (JSON.parse(fs.readFileSync(stateFile, "utf8")) as { t3Probe?: { ok?: boolean } | null }).t3Probe ?? null;
    if (probed?.ok !== true) await sleep(500);
  }
  check("RC-12: the startup check recorded T3 answering, once it was up", probed?.ok === true, probed);
  const later = await control.botsProvider();
  check("RC-12: and still no such problem", later.ok && answersAsT3(later.value.problems) === null, later.ok ? later.value.problems : later.error);

  // ---- RC-17, part 1: a Bot whose intro waits on its question card -----------------------------
  const first = browse([
    ...pairing(),
    { goto: `${web}/bots/new/blank` },
    { waitFor: "[data-testid=bot-name]" },
    { sleep: 900 },
    { type: ["[data-testid=bot-name]", "Lifecycle QA"] },
    { type: ["[data-testid=bot-description]", "Checks the intro restart and the delete."] },
    // The short form (simplify-v04 change 8): the provider sits under More options, and only when there is a choice.
    { click: "[data-testid=more-options-toggle]" },
    { sleep: 500 },
    { eval: `(() => { const select = ${q("[data-testid=bot-provider]")}; if (select && !select.textContent.startsWith('Fake agent')) ${pointer("select")}; return 'noop'; })()` },
    { sleep: 500 },
    { eval: `(() => { const option = [...document.querySelectorAll('[role=option]')].find((o) => o.textContent.startsWith('Fake agent')); if (option) ${pointer("option")}; return 'noop'; })()` },
    { sleep: 700 },
    { eval: `(() => { const t = ${q("[data-testid=bot-provider]")}?.textContent ?? null; const instance = ${q("[data-testid=bot-model]")}?.getAttribute('data-instance') ?? null; if (t === null ? instance !== 'fake' : !t.startsWith('Fake agent')) throw new Error('refusing to create a Bot on ' + (t ?? instance)); return t ?? instance; })()` },
    { click: "[data-testid=create-bot]" },
    until("a.chat", `/^\\/bots\\/[a-z0-9-]+$/.test(location.pathname)`),
    probe("a.slug", `location.pathname.split('/')[2]`),
    until("a.hello", hasHello),
    { sleep: 1500 },
    probe("a.card", `!!${q("[data-testid=question-card]")}`),
    probe("a.quiet", `!(${introShown})`),
    probe("a.offer", `!!${q("[data-testid=intro-cut-off]")}`),
    probe("a.seen", `({ chips: [...document.querySelectorAll('[data-testid=event-chip]')].map((chip) => chip.getAttribute('data-icon') + ':' + chip.textContent), cards: [...document.querySelectorAll('[data-testid$=-card]')].map((card) => card.getAttribute('data-testid')) })`),
  ]);
  await settle();
  const slug = String(first.get("a.slug") ?? "");
  check("RC-17 set-up: a new Bot's chat opens on its hello, no question card, no intro turn shown (D54)", first.get("a.hello") === true && first.get("a.card") === false && first.get("a.quiet") === true, { slug, hello: first.get("a.hello"), card: first.get("a.card"), quiet: first.get("a.quiet"), seen: first.get("a.seen") });
  check("RC-17: no restart offer on a new Bot", first.get("a.offer") === false);
  const state = await control.botState(slug);
  const stored = state.ok ? (state.value as { homeThreadId: string; workspaceRoot: string; intro?: { status: string } }) : null;
  if (stored === null || !state.ok) throw new Error(`no BotState for ${slug}: ${state.ok ? "" : `${state.status} ${state.error}`}`);
  const threadId = stored.homeThreadId;
  check("RC-17 set-up: a new Bot's BotState.intro is pending (the hello; nothing sent)", stored.intro?.status === "pending", stored.intro);

  // A Bot made before the hello: its intro was a TURN (BotState.intro "sent", the turn's fixed ids).
  // The fake agent's intro reply is made slow for this one turn (its scripts folder, on the fake
  // instance only until the restart below rewrites it), so the restart finds it running.
  const fakeScripts = path.join(scratch, "fake-scripts");
  fs.mkdirSync(fakeScripts, { recursive: true });
  fs.writeFileSync(path.join(fakeScripts, "intro.json"), `${JSON.stringify({ title: "A slow intro", description: "Still running when the server restarts.", steps: [{ say: "Hi, I'm Lifecycle QA." }, { slow: "Getting to know you", ms: 120_000 }] }, null, 2)}\n`);
  await withT3Script(t3("providers:manage"), (client) =>
    client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent (no model)", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")], environment: { OPEN_BOTS_FAKE_SCRIPT_DIR: fakeScripts } }),
  );
  const ids = introIds(threadId);
  const older = await control.putBotState(slug, { ...(state.value as Record<string, unknown>), intro: { status: "sent", at: new Date().toISOString(), messageId: ids.messageId } }, { ifMatch: state.etag ?? null });
  if (!older.ok) throw new Error(`seeding the older intro: ${older.status} ${older.error}`);
  await withT3Script(t3(), (client) => client.send(threadId, `${INTRO_MARKER}\nThis message is from OpenBots, not from your owner. Introduce yourself to your owner in one short message.`, { commandId: ids.commandId, messageId: ids.messageId }));
  let running: string | undefined;
  for (let tries = 0; tries < 60 && running !== "running"; tries += 1) {
    const chat = await withT3Script(t3(), (client) => client.threadChat(threadId));
    running = chat.runs.find((run) => run.userMessageId === ids.messageId)?.status;
    if (running !== "running") await sleep(500);
  }
  check("RC-17 set-up: the older Bot's intro turn is running", running === "running", running);

  // The server restarts mid-turn: T3 cuts the intro's turn off.
  openbots("restart", ...serverArgs);
  await settle();
  fs.rmSync(fakeScripts, { recursive: true, force: true });
  const cut = await withT3Script(t3(), (client) => client.threadChat(threadId));
  const introRun = cut.runs.find((run) => run.userMessageId === introIds(threadId).messageId);
  check("RC-17: the restart interrupted the intro's run", introRun !== undefined && ["interrupted", "failed", "cancelled"].includes(introRun.status), introRun?.status);

  // ---- RC-09 set-up: Claude transcripts for the folder, beside another folder's -------------------
  const claudeBots = path.join(scratch, "claude-bots");
  const folder = path.join(scratch, "projects", slug);
  const session = "a21d3f54-e8e8-48ad-98ac-c5df993aee44";
  const otherSession = "7a59531e-8c3d-44b4-9858-f1749b1b5c99";
  const plant = (file: string, text = "{}\n") => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    return file;
  };
  const planted = [
    plant(path.join(claudeBots, "projects", claudeKey(folder), `${session}.jsonl`), `${JSON.stringify({ type: "user", cwd: folder, sessionId: session })}\n`.repeat(200)),
    plant(path.join(claudeBots, "projects", claudeKey(folder), session, "subagents", "agent-a1.jsonl")),
    plant(path.join(claudeBots, "file-history", session, "abc@v1"), "USER.md before the edit\n"),
    plant(path.join(claudeBots, "tasks", session, "1.json")),
    plant(path.join(claudeBots, "todos", `${session}-agent-${session}.json`), "[]\n"),
  ];
  // <projects>/lifecycle/qa: a folder Claude files under the same project dir as <projects>/lifecycle-qa.
  const twin = path.join(scratch, "projects", ...slug.split("-"));
  const twinSession = "e5e1699a-93cc-4462-b018-96e07952a715";
  const kept = [
    plant(path.join(claudeBots, "projects", claudeKey(path.join(scratch, "projects", "someone-else")), `${otherSession}.jsonl`)),
    plant(path.join(claudeBots, "projects", `${claudeKey(folder)}-2`, `${otherSession}.jsonl`)),
    plant(path.join(claudeBots, "file-history", otherSession, "x@v1")),
    plant(path.join(claudeBots, "projects", claudeKey(folder), `${twinSession}.jsonl`), `${JSON.stringify({ type: "user", cwd: twin, sessionId: twinSession })}\n`),
    plant(path.join(claudeBots, "projects", claudeKey(folder), "memory", "MEMORY.md"), "about lifecycle/qa\n"),
    plant(path.join(claudeBots, "file-history", twinSession, "y@v1")),
  ];
  const providerLog = path.join(scratch, "t3home", "userdata", "logs", "provider", `events.${threadId}.log`);
  check("RC-09: T3 keeps a provider log of the Bot's chat", fs.existsSync(providerLog), providerLog);

  // ---- RC-17, part 2: Restart intro; RC-09: the dialog and Delete --------------------------------
  const second = browse([
    ...pairing(),
    { goto: `${web}/bots/${slug}` },
    until("b.offer", `!!${q("[data-testid=intro-cut-off]")}`),
    probe("b.attempt", `${q("[data-testid=intro-cut-off]")}?.getAttribute('data-attempt')`),
    probe("b.offerText", `${q("[data-testid=intro-cut-off]")}?.innerText`),
    ...shot("1-intro-cut-off"),
    { click: "[data-testid=intro-restart]" },
    // The restarted intro asks nothing (bots/intro.ts introMessage): the Bot's hello is its whole reply.
    until("b.reply", `${mainText}.includes(${JSON.stringify(INTRO_HELLO_END)})`, 30_000),
    until("b.offerAfter.gone", `!${q("[data-testid=intro-cut-off]")}`),
    probe("b.offerAfter", `!!${q("[data-testid=intro-cut-off]")}`),
    { sleep: 1500 },
    probe("b.card", `!!${q("[data-testid=question-card]")}`),
    ...shot("2-intro-restarted"),
    { eval: "location.reload(), 'reloaded'" },
    { waitFor: "[data-testid=app-shell]" },
    until("b.reload.ready", `${mainText}.includes(${JSON.stringify(INTRO_HELLO_END)})`),
    { sleep: 2500 },
    probe("b.reload.offer", `!!${q("[data-testid=intro-cut-off]")}`),
  ]);
  await settle();
  // T3's ids for both intro turns, read before the delete (server 0.1.15 erases a deleted chat's messages).
  const beforeDelete = await withT3Script(t3(), (client) => client.threadChat(threadId));
  const introRuns = beforeDelete.runs.map((run) => run.userMessageId).filter((id) => typeof id === "string" && id.startsWith("openbots-intro:"));
  check("RC-17: T3 has the first intro and the restarted one, each with its own id", JSON.stringify(introRuns) === JSON.stringify([introIds(threadId).messageId, introIds(threadId, 2).messageId]), introRuns);

  const third = browse([
    ...pairing(),
    { goto: `${web}/bots/${slug}/delete` },
    // What goes and what stays are folded under "What's removed"; the slug is asked only of a Bot with apps or a routine on.
    { click: "[data-testid=delete-details-toggle]" },
    until("c.transcripts", `${q("[data-testid=delete-transcripts]")}?.innerText`),
    probe("c.kept", `${q("[data-testid=delete-kept]")}?.innerText`),
    ...shot("3-delete-dialog"),
    { eval: `(() => { const field = ${q("[data-testid=delete-confirm-input]")}; if (!field) return 'no slug asked'; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, ${JSON.stringify(slug)}); field.dispatchEvent(new Event('input', { bubbles: true })); return 'slug typed'; })()` },
    // From the press on, every address and every toast the page shows, with when (ms after the
    // press): a toast that comes and goes while another step waits is still seen, and a failure
    // says what the page did instead.
    { eval: `(() => { const t0 = performance.now(); const trail = { paths: [], toasts: [] }; window.__deleteTrail = trail; const look = () => { const ms = Math.round(performance.now() - t0); if (trail.paths.at(-1)?.path !== location.pathname) trail.paths.push({ ms, path: location.pathname }); for (const node of document.querySelectorAll('[data-slot=toast-viewport] > [data-position]')) { const text = node.textContent ?? ''; if (text && !trail.toasts.some((seen) => seen.text === text)) trail.toasts.push({ ms, text }); } }; new MutationObserver(look).observe(document.body, { childList: true, subtree: true, characterData: true }); setInterval(look, 50); look(); return 'trail on'; })()` },
    // The helper's click is el.click(), silent on a disabled button: wait until Delete can be pressed.
    until("c.pressable", `!!document.querySelector('[data-testid=confirm-delete]:not([disabled])')`),
    { click: "[data-testid=confirm-delete]" },
    // The press lands on Home, and Home on a computer opens the next Bot at once (home/landing.ts):
    // "/" lasts a few ms (11 to 28 ms measured), shorter than a poll, so the trail is read, not the address.
    until("c.home", `window.__deleteTrail.paths.some((seen) => seen.path === '/')`),
    // The dialog closes at once and the delete runs behind it: its toast says when it ended.
    until("c.toast", `window.__deleteTrail.toasts.map((seen) => seen.text).find((text) => /Deleted|Couldn't delete/.test(text))`, 30_000),
    probe("c.trail", `window.__deleteTrail`),
  ]);
  await settle();
  check("RC-17: after the restart the chat offers Restart intro (attempt 2)", second.get("b.offer") === true && second.get("b.attempt") === "2", [second.get("b.offer"), second.get("b.attempt")]);
  check("RC-17: the offer says what happened", String(second.get("b.offerText")).includes("The intro was cut off before it finished"), second.get("b.offerText"));
  // The second intro turn's reply (T3's ids for both turns are checked at the end).
  check("RC-17: Restart intro runs a second intro turn, and the Bot's hello arrives", second.get("b.reply") === true, second.get("b.reply"));
  check("RC-17: the restarted intro asks nothing: no question card (D54)", second.get("b.card") === false, second.get("b.card"));
  check("RC-17: the offer is gone once it runs", second.get("b.offerAfter") === false);
  check("RC-17: after a reload a completed intro is not offered again", second.get("b.reload.ready") === true && second.get("b.reload.offer") === false);
  check("RC-09: the dialog names the transcripts and the server's logs", /Claude's transcript of its session and the server's logs of its chat \(\d+(\.\d)? KB\), outside the folder/.test(String(third.get("c.transcripts"))), third.get("c.transcripts"));
  check("RC-09: the dialog says what stays: the server's note of the chat (not its messages), the app-tool record", String(third.get("c.kept")).includes("A note in the server's database that the chat existed") && String(third.get("c.kept")).includes("the server erases a deleted chat's messages") && String(third.get("c.kept")).includes("which app tools it used"), third.get("c.kept"));
  check("RC-09: and that the project dir it shares with lifecycle/qa stays", String(third.get("c.kept")).includes("is shared with another folder"), third.get("c.kept"));
  check("RC-09: Delete can be pressed once the dialog has read the folder", third.get("c.pressable") === true);
  say(`      RC-09 after the press: ${JSON.stringify(third.get("c.trail"))}`);
  check("RC-09: Delete went through (its Deleted toast)", third.get("c.home") === true && String(third.get("c.toast")).startsWith("Deleted"), { home: third.get("c.home"), toast: third.get("c.toast") });
  const trailPaths = ((third.get("c.trail") as { paths?: ReadonlyArray<{ path: string }> } | undefined)?.paths ?? []).map((seen) => seen.path);
  check("RC-09: and the page left the deleted Bot for Home, never back to it", trailPaths.includes("/") && !trailPaths.slice(trailPaths.indexOf("/")).some((seen) => seen === `/bots/${slug}` || seen.startsWith(`/bots/${slug}/`)), trailPaths);

  // ---- RC-09: what the delete removed, and what it left -------------------------------------------
  check("RC-09: the Bot folder is gone", !fs.existsSync(folder));
  for (const file of planted) check(`RC-09: removed ${path.relative(claudeBots, file)}`, !fs.existsSync(file));
  for (const file of kept) check(`RC-09: left another session's ${path.relative(claudeBots, file)}`, fs.existsSync(file));
  // The launcher's sweep and T3's own purge of the deleted chat both remove it, just after the toast.
  for (let waited = 0; waited < 5000 && fs.existsSync(providerLog); waited += 250) await sleep(250);
  check("RC-09: T3's provider log of the chat is gone (within 5 s of the toast)", !fs.existsSync(providerLog));
  check("RC-09: the BotState is gone", !(await control.botState(slug)).ok);
  await sleep(3000);
  info("RC-09: T3's provider log 3 s after the delete", fs.existsSync(providerLog) ? `written again (closing the session): ${fs.statSync(providerLog).size} bytes` : "not written again");
  // The launcher sweeps a deleted Bot's conversation again 10 s after the delete.
  await sleep(9000);
  check("RC-09: and gone again after the launcher's second sweep", !fs.existsSync(providerLog));

  // What T3 keeps (server 0.1.15, its thread-content.purge): the thread row, marked deleted; its
  // messages, events and title are erased (the dialog's Kept line says so).
  const db = new DatabaseSync(path.join(scratch, "t3home", "userdata", "statev2.sqlite"), { readOnly: true });
  try {
    const thread = db.prepare("SELECT deleted_at FROM orchestration_v2_projection_threads WHERE thread_id = ?").get(threadId) as { deleted_at: string | null } | undefined;
    const messages = db.prepare("SELECT count(*) AS n FROM orchestration_v2_projection_messages WHERE thread_id = ?").get(threadId) as { n: number };
    const events = db.prepare("SELECT count(*) AS n FROM orchestration_v2_events WHERE thread_id = ?").get(threadId) as { n: number };
    check("RC-09: T3 marks the chat deleted", typeof thread?.deleted_at === "string", thread);
    check("RC-09: and erases its messages and events (as the dialog says)", messages.n === 0 && events.n === 0, { messages: messages.n, events: events.n, before: beforeDelete.runs.length });
  } finally {
    db.close();
  }
} finally {
  try {
    openbots("stop");
  } catch {
    // already stopped
  }
  if (!values.keep) {
    // The launcher leaves parts of the stack read-only: make them writable before removing them.
    try {
      execFileSync("chmod", ["-R", "u+w", scratch]);
    } catch {
      // nothing left to make writable
    }
    removeState(scratch);
  } else say(`kept ${scratch}`);
}
say(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
