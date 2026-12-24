#!/usr/bin/env node
// A long chat's collapsed work (research 29 R7; T3 #26240), end to end on a PRIVATE throwaway server
// (this checkout's launcher, a scratch state dir, its own ports; the shared stack is never touched)
// with the fake agent, in headless Chrome against the built bot-web.
//
// T3 sends a finished run's work group of over 150 steps in the bounded snapshot as its FIRST step
// with `deferredWork { cursor, itemCount, lastOrdinal }` and leaves the rest out; the same change
// keeps the latest user message in the first window. bot-web shows "N more steps" under that step
// (`more-steps`); a tap loads the rest with `thread.loadEarlier({ workAnchorId })`.
//
// One Bot on the fake agent; its home chat runs `/script tools` (a short run with steps), then
// `/script long-work` (160 reads), then a plain "after the long run" (echoed). Then the chat is
// opened COLD in a fresh browser (the bounded snapshot applies) at 1440x900 and at 390x844:
//   - the latest user message is on screen;
//   - the long run's "Worked for" fold, opened, has exactly one `more-steps` reading "159 more steps"
//     and far fewer than 160 step rows; the short run's fold has none;
//   - a tap goes to loading, then the button goes and the fold has every step (>= 160 rows);
//   - no error toast, no page errors.
// Shots of the opened fold with the button: 1440 and 390, dark and light.
//
//   node scripts/qa/long-chat-e2e.ts [--t3-port 4941 --control-port 4942 --web-port 5341] [--out DIR] [--keep]
import "../lib/privateHome.mjs";

import { execFileSync, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { integrityOf } from "../../packages/bot-kit/src/domain/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { removeState } from "./removeState.mjs";
import { devRoot } from "../lib/ownHome.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5341" },
    "t3-port": { type: "string", default: "4941" },
    "control-port": { type: "string", default: "4942" },
    out: { type: "string", default: path.join(devRoot(), "runs/build-wp0-bump/shots/r7") },
    keep: { type: "boolean", default: false },
  },
});
const RESERVED = ["3773", "3774", "4773", "4779", "5174", "4983", "4989", "5384", "5083", "5089", "5484", "5284"];
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (RESERVED.includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; the rest other stacks')`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");

const LONG_STEPS = 160; // packages/fake-agent/scripts/long-work.json
const INLINE_LIMIT = 150; // T3's THREAD_HISTORY_INLINE_WORK_ITEM_LIMIT (apps/server/src/orchestration-v2/threadHistoryPaging.ts)
const MORE_TEXT = `${LONG_STEPS - 1} more steps`;
const AFTER = "after the long run";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "long-chat-e2e-state-"));
const env = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]! };
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const say = (text: string) => process.stdout.write(`${text}\n`);
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
};
const observed: Record<string, unknown> = {};
const observe = (name: string, value: unknown) => {
  observed[name] = value;
  say(`obs  ${name}: ${JSON.stringify(value)}`);
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const FAKE = { instanceId: "fake", model: "default" };
const out = path.resolve(values.out!);
fs.mkdirSync(out, { recursive: true });

type Step = Record<string, unknown>;
const until = (expression: string, ms = 20_000): Step => ({
  eval: `new Promise((resolve) => { const t0 = Date.now(); const tick = () => { if (${expression} || Date.now() - t0 > ${ms}) resolve('noop'); else setTimeout(tick, 100); }; tick(); })`,
});
const json = (label: string, body: string): Step => ({ eval: `JSON.stringify({ label: ${JSON.stringify(label)}, value: (() => { ${body} })() })` });
const theme = (dark: boolean): Array<Step> => [{ dark }, { eval: `document.documentElement.classList.toggle('dark', ${dark}), 'noop'` }, { sleep: 400 }];
/** A real click (pointer and mouse events), as a tap or a mouse does it. */
const pressJs = (target: string) =>
  `(() => { const el = ${target}; if (!el) return false; const o = { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse', isPrimary: true }; for (const [C, t] of [[PointerEvent, 'pointerdown'], [MouseEvent, 'mousedown'], [PointerEvent, 'pointerup'], [MouseEvent, 'mouseup'], [MouseEvent, 'click']]) el.dispatchEvent(new C(t, o)); return true; })()`;

/** Every "Worked for" fold in the feed, with its step list (by aria-controls) when open. */
const FOLDS_JS = `[...document.querySelectorAll('[data-testid=worked-toggle]')].map((toggle) => {
  const id = toggle.getAttribute('aria-controls');
  const list = id ? document.getElementById(id) : null;
  return {
    id, text: toggle.textContent, expanded: toggle.getAttribute('aria-expanded'),
    rows: list ? list.querySelectorAll('[data-status]').length : null,
    more: list ? [...list.querySelectorAll('[data-testid=more-steps]')].map((b) => ({ text: b.textContent, state: b.getAttribute('data-state') })) : null,
  };
})`;
/** The long run's step list: the one that holds (or held) the most rows or a more-steps button. */
const LONG_LIST_JS = `(() => { const lists = [...document.querySelectorAll('[data-testid=step-list]')]; return lists.find((l) => l.querySelector('[data-testid=more-steps]')) ?? lists.sort((a, b) => b.querySelectorAll('[data-status]').length - a.querySelectorAll('[data-status]').length)[0] ?? null; })()`;
const TOASTS_JS = `[...document.querySelectorAll('[data-slot=toast-viewport] [data-slot=toast-title], [data-slot=toast-viewport] [data-slot=toast-description]')].map((n) => n.textContent)`;

/** The cold-load checks and shots at one size: open every fold, read, shoot both themes, tap, read. */
const scenario = (tag: string, width: number, height: number, chatPath: string): Array<Step> => [
  { viewport: [width, height] },
  { goto: `${web}${chatPath}` },
  until(`[...document.querySelectorAll('[data-testid=user-message]')].some((n) => n.textContent.includes(${JSON.stringify(AFTER)}))`, 30_000),
  { sleep: 2_000 },
  json(
    "cold",
    `const users = [...document.querySelectorAll('[data-testid=user-message]')];
     const latest = users.find((n) => n.textContent.includes(${JSON.stringify(AFTER)}));
     const box = latest?.getBoundingClientRect();
     return { users: users.map((n) => n.textContent), latestInView: !!box && box.bottom > 0 && box.top < innerHeight && box.width > 0, latestIsLast: users.at(-1) === latest, folds: ${FOLDS_JS}, moreAnywhere: document.querySelectorAll('[data-testid=more-steps]').length };`,
  ),
  // Open every closed fold (the newest run's may already be open).
  { eval: `(() => { for (const t of document.querySelectorAll('[data-testid=worked-toggle][aria-expanded=false]')) ${pressJs("t")}; return 'noop'; })()` },
  until("document.querySelector('[data-testid=more-steps]')", 10_000),
  { sleep: 800 },
  json("opened", `return { folds: ${FOLDS_JS}, more: [...document.querySelectorAll('[data-testid=more-steps]')].map((b) => ({ text: b.textContent, state: b.getAttribute('data-state') })), longRows: ${LONG_LIST_JS}?.querySelectorAll('[data-status]').length ?? null };`),
  { eval: "document.querySelector('[data-testid=more-steps]')?.scrollIntoView({ block: 'center' }), 'noop'" },
  { sleep: 500 },
  ...theme(true),
  { screenshot: path.join(out, `more-steps-${tag}-dark.png`) },
  ...theme(false),
  { screenshot: path.join(out, `more-steps-${tag}-light.png`) },
  ...theme(true),
  // The tap: record every state the button passes through, and whether it goes.
  {
    eval: `(() => {
      const button = document.querySelector('[data-testid=more-steps]');
      window.__moreStates = button ? [button.getAttribute('data-state') + '|' + button.textContent] : [];
      new MutationObserver(() => { const b = document.querySelector('[data-testid=more-steps]'); const s = b ? b.getAttribute('data-state') + '|' + b.textContent : 'gone'; if (window.__moreStates.at(-1) !== s) window.__moreStates.push(s); }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-state', 'aria-busy'], characterData: true });
      ${pressJs("button")};
      return 'noop';
    })()`,
  },
  until("!document.querySelector('[data-testid=more-steps]') || document.querySelector('[data-testid=more-steps][data-state=error]')", 20_000),
  { sleep: 1_500 },
  json("loaded", `const list = ${LONG_LIST_JS}; return { states: window.__moreStates, more: document.querySelectorAll('[data-testid=more-steps]').length, longRows: list?.querySelectorAll('[data-status]').length ?? null, folds: ${FOLDS_JS}, toasts: ${TOASTS_JS} };`),
  { eval: `(() => { const list = ${LONG_LIST_JS}; list?.querySelectorAll('[data-status]')[${LONG_STEPS - 1}]?.scrollIntoView({ block: 'center' }); return 'noop'; })()` },
  { sleep: 500 },
  { screenshot: path.join(out, `loaded-${tag}-dark.png`) },
];

let web = "";
async function browse(name: string, steps: ReadonlyArray<Step>): Promise<Map<string, unknown>> {
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  const file = path.join(scratch, `steps-${name}.json`);
  fs.writeFileSync(file, JSON.stringify([{ goto: link }, { waitFor: "[data-testid=app-shell]" }, { sleep: 1_500 }, ...steps]), { mode: 0o600 });
  const stdout = await new Promise<string>((resolve) => {
    const child = spawn("nice", ["-n", "10", process.execPath, path.join(repo, "scripts/qa/browser.mjs"), "--steps", file, "--timeout", "120000"], { stdio: ["ignore", "pipe", "inherit"] });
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
  const seen = new Map(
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
  fs.writeFileSync(path.join(out, `seen-${name}.json`), JSON.stringify(Object.fromEntries(seen), null, 2));
  return seen;
}

type Fold = { id: string | null; text: string; expanded: string | null; rows: number | null; more: Array<{ text: string; state: string }> | null };
function judge(tag: string, seen: Map<string, unknown>) {
  const cold = seen.get("cold") as { users: Array<string>; latestInView: boolean; latestIsLast: boolean; folds: Array<Fold>; moreAnywhere: number } | undefined;
  check(`${tag}: the latest user message "${AFTER}" is on screen after a cold load`, cold?.latestInView === true && cold.latestIsLast, cold && { users: cold.users, inView: cold.latestInView });
  const opened = seen.get("opened") as { folds: Array<Fold>; more: Array<{ text: string; state: string }>; longRows: number | null } | undefined;
  check(`${tag}: exactly one more-steps button in the chat, reading "${MORE_TEXT}"`, opened?.more.length === 1 && opened.more[0]!.text.trim() === MORE_TEXT && opened.more[0]!.state === "idle", opened?.more);
  check(`${tag}: before the tap the long run's fold has far fewer than ${LONG_STEPS} step rows`, typeof opened?.longRows === "number" && opened.longRows < LONG_STEPS - INLINE_LIMIT + 10 && opened.longRows >= 1, opened?.longRows);
  const withButton = (opened?.folds ?? []).filter((fold) => (fold.more ?? []).length > 0);
  const others = (opened?.folds ?? []).filter((fold) => (fold.more ?? []).length === 0);
  check(`${tag}: the short run's fold (tools) is open with its steps and has no more-steps`, withButton.length === 1 && others.some((fold) => fold.expanded === "true" && (fold.rows ?? 0) >= 5), opened?.folds);
  const loaded = seen.get("loaded") as { states: Array<string>; more: number; longRows: number | null; folds: Array<Fold>; toasts: Array<string> } | undefined;
  check(`${tag}: the tap shows loading first`, (loaded?.states ?? []).some((state) => state.startsWith("loading|") && state.includes("Loading")), loaded?.states);
  check(`${tag}: then the button goes`, loaded?.more === 0 && loaded.states.at(-1) === "gone", loaded && { more: loaded.more, states: loaded.states });
  check(`${tag}: then the long run's fold holds every step (>= ${LONG_STEPS} rows)`, (loaded?.longRows ?? 0) >= LONG_STEPS, loaded?.longRows);
  check(`${tag}: no error toast`, (loaded?.toasts ?? []).every((text) => !/couldn|error|fail|wrong/i.test(text)), loaded?.toasts);
  observe(`${tag}: folds after the load`, loaded?.folds.map((fold) => ({ text: fold.text, rows: fold.rows, more: fold.more?.length ?? null })));
}

let exitCode = 0;
try {
  openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!);
  web = `http://127.0.0.1:${values["web-port"]}`;
  const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
  let cached: { readonly token: string; readonly at: number } | null = null;
  const t3 = (...scopes: Array<string>) => {
    if (scopes.length > 0) return { url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token };
    if (cached === null || Date.now() - cached.at > 10 * 60_000) cached = { token: (JSON.parse(openbots("token", "--json")) as { token: string }).token, at: Date.now() };
    return { url: t3Url, token: cached.token };
  };
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  // This checkout's fake agent (so its long-work script is there).
  await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) =>
    client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }),
  );
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);

  /**
   * Sends `text` and waits for its run to finish with `reply` in it. (The script client's projection is
   * T3's compatibility window, row-limited and never deferred: after the long run it holds the reads
   * and the reply but not the user message, so the wait goes by the reply.)
   */
  const turn = async (threadId: string, text: string, reply: string) => {
    await withT3Script(t3(), (client) => client.send(threadId, text));
    const started = Date.now();
    for (;;) {
      const view = await withT3Script(t3(), (client) => client.thread(threadId));
      if (!view.running && view.messages.at(-1)?.role === "assistant" && view.messages.at(-1)!.text.includes(reply)) return { view, ms: Date.now() - started };
      if (Date.now() - started > 90_000) throw new Error(`"${text}" not done after 90 s (run ${view.runStatus}; last messages ${JSON.stringify(view.messages.slice(-3).map((m) => [m.role, m.text.slice(0, 80)]))})`);
      await sleep(400);
    }
  };

  // A Bot as bots.ts makes one: folder, project, bot.json, a pinned home chat with auto-settle off, BotState.
  const slug = "archivist";
  const workspaceRoot = path.join(listing.value.root, slug);
  await control.createBotFolder(slug);
  const spec = { specVersion: 1, id: slug, version: "1.0.0", name: "Archivist", description: "QA: a long chat's collapsed work.", avatar: { shape: "squircle", color: "#7c6cf2" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa long chat" } };
  const botJson = `${JSON.stringify(spec, null, 2)}\n`;
  const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot, title: spec.name }));
  await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
  const homeId = String(await withT3Script(t3(), (client) => client.launchThread({ projectId, title: spec.name, model: FAKE, runtimeMode: "approval-required" })));
  await withT3Script(t3(), (client) => client.pinThread(homeId));
  await withT3Script(t3(), (client) => client.setAutoSettle(homeId, false));
  const state = { ...(botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot, homeThreadId: homeId, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown>), generated: { "bot.json": integrityOf(botJson) } };
  const saved = await control.putBotState(slug, state as never, { create: true });
  if (!saved.ok) throw new Error(`BotState ${slug}: ${saved.error}`);

  const short = await turn(homeId, "/script tools", "The brief is updated");
  observe("the short run (/script tools) took ms", short.ms);
  const long = await turn(homeId, "/script long-work", "Read all 160 daily notes");
  observe("the long run (/script long-work) took ms", long.ms);
  check("the long run finished, completed, well under a minute", long.view.runStatus === "completed" && long.ms < 60_000, { status: long.view.runStatus, ms: long.ms });
  const after = await turn(homeId, AFTER, AFTER);
  check(`"${AFTER}" is echoed`, after.view.assistantText.includes(AFTER), after.view.assistantText.slice(-200));

  // The wire: the bounded snapshot a cold load gets (the same HTTP read the adapter's script client uses).
  // `deferWork=1` is the opt-in the client runtime sends (its subscribeThread's `acceptDeferredWork`).
  const token = t3().token;
  const boundedRead = async (deferWork: boolean) => (await (await fetch(`${t3Url}/api/orchestration/threads/${encodeURIComponent(homeId)}/bounded${deferWork ? "?deferWork=1" : ""}`, { headers: { Authorization: `Bearer ${token}`, "x-t3-orchestration-protocol": "2" } })).json()) as {
    projection?: { visibleTurnItems?: Array<{ sourceItemId?: string; item: { id: string; type: string; deferredWork?: { itemCount: number; lastOrdinal: number; cursor: string } } }>; messages?: Array<{ role: string; text: string }> };
    hasMoreHistory?: boolean;
  };
  const bounded = await boundedRead(true);
  const plain = await boundedRead(false);
  observe("wire, no opt-in: rows / dynamic_tool rows / the latest user message in it / the run's user message in it", [
    plain.projection?.visibleTurnItems?.length,
    plain.projection?.visibleTurnItems?.filter((row) => row.item.type === "dynamic_tool").length,
    (plain.projection?.messages ?? []).some((message) => message.role === "user" && message.text === AFTER),
    (plain.projection?.messages ?? []).some((message) => message.role === "user" && message.text === "/script long-work"),
  ]);
  const rows = bounded.projection?.visibleTurnItems ?? [];
  fs.writeFileSync(path.join(out, "wire-anchor.json"), JSON.stringify(rows.find((row) => row.item.deferredWork !== undefined) ?? null, null, 2));
  const anchors = rows.filter((row) => row.item.deferredWork !== undefined);
  observe("wire: bounded snapshot rows", rows.length);
  observe("wire: hasMoreHistory", bounded.hasMoreHistory);
  observe("wire: anchors", anchors.map((row) => ({ sourceItemId: row.sourceItemId, itemId: row.item.id, type: row.item.type, itemCount: row.item.deferredWork!.itemCount, lastOrdinal: row.item.deferredWork!.lastOrdinal })));
  check("wire: one anchor with deferredWork.itemCount = 160 (the whole group, the anchor included)", anchors.length === 1 && anchors[0]!.item.deferredWork!.itemCount === LONG_STEPS, anchors.map((row) => row.item.deferredWork));
  check("wire: the bounded snapshot leaves the rest of the group out", rows.filter((row) => row.item.type === "dynamic_tool").length < LONG_STEPS, rows.filter((row) => row.item.type === "dynamic_tool").length);
  check(`wire: the latest user message "${AFTER}" and the long run's "/script long-work" are in the first window`, ["/script long-work", AFTER].every((text) => (bounded.projection?.messages ?? []).some((message) => message.role === "user" && message.text === text)), (bounded.projection?.messages ?? []).map((message) => [message.role, message.text.slice(0, 40)]));

  const chatPath = `/bots/${slug}`;
  judge("1440", await browse("desktop", scenario("1440", 1440, 900, chatPath)));
  judge("390", await browse("phone", scenario("390", 390, 844, chatPath)));
  fs.writeFileSync(path.join(out, "observed.json"), JSON.stringify(observed, null, 2));
  say(`screenshots and observed.json in ${out}`);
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
  else say(`kept the scratch state in ${scratch}`);
}
const failed = checks.filter((entry) => !entry.ok).length;
say(JSON.stringify({ checks: checks.length, failed }));
process.exit(failed > 0 || exitCode !== 0 ? 1 : 0);
