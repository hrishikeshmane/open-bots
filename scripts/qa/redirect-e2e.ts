#!/usr/bin/env node
// "Deny and send" (research 29 WP7, T3 #21503) end to end on a PRIVATE throwaway stack (this checkout's
// launcher, a scratch state, its own ports; never 3773/3774, the shared 4773/4779/5174 or the test
// installs), in headless Chrome against the production build (`node scripts/ws.mjs build @open-bots/bot-web`).
//
// Default: the fake agent (no model call). A Bot waits on an approval; the composer still says
// "Message <Bot>" and its send button "Deny and send"; Enter denies the card (the run's line says
// "Declined a command") and the message reaches the Bot. Then a second card (a send, which the
// default permission level asks about), and ⌘↵ queues behind it ("Sent. It reads this
// after you answer.", the card still docked). Shots at 1440 and 390, dark and light.
//
// --real: the release blocker's check of the steer-after-decline race. ONE real Claude Bot (Haiku) and
// ONE real Codex Bot (openai.gpt-5.6-luna), at most 2 turns each (the prompt that raises a card, then
// the redirect): the card is answered "decline" (not closed unanswered), the command never ran, the
// redirect message reached the Bot and it answered it. Started with --with-claude --with-codex.
//
//   node scripts/qa/redirect-e2e.ts [--t3-port 4741 --control-port 4742 --web-port 5141] --out DIR [--real] [--keep]
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { integrityOf } from "../../packages/bot-kit/src/domain/index.ts";
import { BOTS_PROVIDER_INSTANCE_ID } from "../../packages/t3-adapter/src/botsInstance.ts";
import { CODEX_BOTS_INSTANCE_ID } from "../../packages/t3-adapter/src/codexBots.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import type { ThreadChatView } from "../../packages/t3-adapter/src/types.ts";
// @ts-ignore: plain JS helper
import { reapProcessesUnder } from "../lib/codexOffline.mjs";
// @ts-ignore: plain JS helper
import { devRootHostEnv, seedScratchCodexStamp } from "../lib/privateStack.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4741" },
    "control-port": { type: "string", default: "4742" },
    "web-port": { type: "string", default: "5141" },
    out: { type: "string", default: path.join(os.tmpdir(), "redirect-e2e") },
    real: { type: "boolean", default: false },
    keep: { type: "boolean", default: false },
  },
});
const RESERVED = ["3773", "3774", "4773", "4779", "5174", "4883", "4889", "5284", "4983", "4989", "5384", "5083", "5089", "5484", "4412"];
const ports = { t3: values["t3-port"]!, control: values["control-port"]!, web: values["web-port"]! };
for (const port of Object.values(ports)) if (RESERVED.includes(port)) throw new Error(`port ${port} is not this run's`);
const dist = path.join(repo, "apps/bot-web/dist");
if (!fs.existsSync(path.join(dist, "index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");
const real = values.real === true;
const out = path.resolve(values.out!);
fs.mkdirSync(out, { recursive: true });
const web = `http://127.0.0.1:${ports.web}`;
const t3Url = `http://127.0.0.1:${ports.t3}`;
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures += 1;
  const text = detail === undefined ? "" : typeof detail === "string" ? detail : (JSON.stringify(detail) ?? String(detail));
  say(`${ok ? "PASS" : "FAIL"}  ${name}${text ? `  (${text.slice(0, 900)})` : ""}`);
  return ok;
};
const info = (name: string, detail: unknown) => say(`INFO  ${name}  (${(typeof detail === "string" ? detail : (JSON.stringify(detail) ?? String(detail))).slice(0, 1500)})`);

// ---- the private stack (real runs: under the dev root, Codex refuses a CODEX_HOME under /tmp) --------
const scratchRoot = real ? path.join(os.homedir(), "opne-bots-dev", "scratch") : os.tmpdir();
fs.mkdirSync(scratchRoot, { recursive: true });
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(scratchRoot, "redirect-e2e-")));
fs.chmodSync(scratch, 0o700);
const devTools = path.join(os.homedir(), "opne-bots-dev", "tools");
if (real && fs.existsSync(path.join(devTools, "sandbox-tools.json"))) fs.cpSync(devTools, path.join(scratch, "tools"), { recursive: true });
const webRoot = path.join(scratch, "web");
fs.cpSync(dist, webRoot, { recursive: true });
const env: Record<string, string | undefined> = { ...process.env, ...(real ? (devRootHostEnv() as Record<string, string>) : {}), OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_T3_PORT: ports.t3, OPEN_BOTS_CONTROL_PORT: ports.control, OPEN_BOTS_WEB_PORT: ports.web };
for (const name of ["OPEN_BOTS_T3_HOME", "OPEN_BOTS_SERVER_HOME", "OPEN_BOTS_SERVER_PORT", "OPEN_BOTS_HOME", "CODEX_HOME"]) delete env[name];
const openbots = (...args: Array<string>) => execFileSync("nice", ["-n", "10", process.execPath, path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const SCOPES = ["orchestration:read", "orchestration:operate", "providers:manage", "filesystem:read", "filesystem:write"];
let cachedToken: { token: string; at: number } | null = null;
const t3 = () => {
  if (cachedToken === null || Date.now() - cachedToken.at > 10 * 60_000) cachedToken = { token: (JSON.parse(openbots("token", "--json", ...SCOPES.flatMap((scope) => ["--scope", scope]))) as { token: string }).token, at: Date.now() };
  return { url: t3Url, token: cachedToken.token };
};

// ---- browser runs (scripts/qa/browser.mjs, a fresh profile each time) ------------------------------
type Step = Record<string, unknown>;
const probe = (name: string, expression: string): Step => ({ eval: `(async () => JSON.stringify({ name: ${JSON.stringify(name)}, value: await (${expression}) }))()` });
const until = (name: string, expression: string, ms = 25_000): Step => ({
  eval: `new Promise((resolve) => { const t0 = Date.now(); const tick = () => { let v; try { v = (${expression}); } catch { v = false; } if (v || Date.now() - t0 > ${ms}) resolve(JSON.stringify({ name: ${JSON.stringify(name)}, value: v && v.nodeType ? true : v || false })); else setTimeout(tick, 200); }; tick(); })`,
});
const pointer = (target: string) =>
  `(() => { const el = ${target}; if (!el) return false; const o = { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse', isPrimary: true }; for (const [C, t] of [[PointerEvent, 'pointerdown'], [MouseEvent, 'mousedown'], [PointerEvent, 'pointerup'], [MouseEvent, 'mouseup'], [MouseEvent, 'click']]) el.dispatchEvent(new C(t, o)); return true; })()`;
const q = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`;
const rowAction = (row: string, button: string) =>
  `(async () => { const r = document.querySelector('[data-testid=check-${row}]'); if (!r) return 'no row'; let b = r.querySelector('[data-testid=${button}]'); if (!b) { r.querySelector('[data-check-toggle]')?.click(); await new Promise((s) => setTimeout(s, 400)); b = r.querySelector('[data-testid=${button}]'); } if (!b) return 'no button (' + r.dataset.status + ')'; b.click(); return 'clicked'; })()`;
const rowStatus = (row: string) => `document.querySelector('[data-testid=check-${row}]')?.dataset.status`;
/** Enter (or ⌘↵/Ctrl+↵ with `mod`) in the composer, as a keyboard would send it. */
const enter = (mod = false): Step => ({
  eval: `(() => { const input = ${q("[data-testid=composer-input]")}; input.focus(); const mac = /Mac/.test(navigator.platform); const init = { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true, metaKey: ${mod} && mac, ctrlKey: ${mod} && !mac }; input.dispatchEvent(new KeyboardEvent('keydown', init)); input.dispatchEvent(new KeyboardEvent('keyup', init)); return 'noop'; })()`,
});
const dark: ReadonlyArray<Step> = [{ dark: true }, { eval: "document.documentElement.classList.toggle('dark', true), 'noop'" }];
const light: ReadonlyArray<Step> = [{ dark: false }, { eval: "document.documentElement.classList.toggle('dark', false), 'noop'" }];
const shots = (name: string): ReadonlyArray<Step> => [...dark, { sleep: 450 }, { screenshot: path.join(out, `${name}-dark.png`) }, ...light, { sleep: 450 }, { screenshot: path.join(out, `${name}-light.png`) }, ...dark];
/** What the checks read: the composer's hint and send label, the dock, the feed's outcome lines and bubbles. */
const composerState = `(() => {
  const text = (element) => (element?.innerText ?? element?.textContent ?? '').replace(/\\s+/g, ' ').trim();
  const input = document.querySelector('[data-testid=composer-input]');
  const send = document.querySelector('[data-testid=composer-send]');
  const composer = document.querySelector('[data-testid=composer]');
  const dock = document.querySelector('[data-testid=decision-dock]');
  const feed = document.querySelector('[data-testid=chat-feed]');
  return {
    placeholder: input?.placeholder ?? null,
    placeholderFits: input ? (() => { const probe = document.createElement('span'); const style = getComputedStyle(input); probe.style.font = style.font; probe.style.whiteSpace = 'nowrap'; probe.style.position = 'absolute'; probe.style.visibility = 'hidden'; probe.textContent = input.placeholder; document.body.append(probe); const wide = probe.getBoundingClientRect().width; probe.remove(); return wide <= input.clientWidth + 1; })() : null,
    // The same two widths, for a failure's detail (what overflows, by how much).
    placeholderRoom: input ? (() => { const probe = document.createElement('span'); const style = getComputedStyle(input); probe.style.font = style.font; probe.style.whiteSpace = 'nowrap'; probe.style.position = 'absolute'; probe.style.visibility = 'hidden'; probe.textContent = input.placeholder; document.body.append(probe); const wide = Math.round(probe.getBoundingClientRect().width); probe.remove(); return { text: wide, field: input.clientWidth, padding: Math.round(parseFloat(style.paddingInlineStart) + parseFloat(style.paddingInlineEnd)), font: style.font }; })() : null,
    sendLabel: send?.getAttribute('aria-label') ?? null,
    dispatch: send?.getAttribute('data-dispatch') ?? null,
    hint: [...(composer?.querySelectorAll('span') ?? [])].map(text).find((line) => /↵ .* · .*↵/.test(line)) ?? null,
    overflow: composer ? composer.scrollWidth - composer.clientWidth : null,
    right: composer ? Math.round(composer.getBoundingClientRect().right) : null,
    width: innerWidth,
    dock: dock ? { count: Number(dock.getAttribute('data-count')), cards: [...dock.querySelectorAll('[data-dock-item]')].map((item) => item.getAttribute('data-dock-item')) } : null,
    note: document.querySelector('[data-testid=dock-sent-note]')?.textContent ?? null,
    phoneHint: document.querySelector('[data-testid=composer-redirect-hint]')?.textContent ?? null,
    outcomes: feed ? [...feed.querySelectorAll('[data-row=outcome]')].map(text) : [],
    lines: feed ? [...feed.querySelectorAll('[data-row]:not([data-row=user]):not([data-row=assistant])')].map(text) : [],
    bubbles: feed ? [...feed.querySelectorAll('[data-row=user]')].map(text) : [],
    toast: document.querySelector('[data-slot=toast-viewport] [data-slot=toast-title]')?.textContent ?? null,
  };
})()`;
function browse(label: string, steps: ReadonlyArray<Step>, timeoutMs = 90_000): Map<string, unknown> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-redirect-steps-"));
  try {
    const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", ports.web))?.[0];
    if (!link) throw new Error("no pairing link");
    const file = path.join(dir, "steps.json");
    fs.writeFileSync(file, JSON.stringify([{ goto: link }, { waitFor: "[data-testid=app-shell]" }, { sleep: 2000 }, { viewport: [1440, 900] }, ...steps]), { mode: 0o600 });
    type Report = { readonly evals: ReadonlyArray<unknown>; readonly pageErrors: ReadonlyArray<unknown>; readonly error?: string };
    let report: Report;
    try {
      report = JSON.parse(execFileSync(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--url", "about:blank", "--steps", file, "--timeout", String(timeoutMs), "--fine-pointer"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: timeoutMs * 3, killSignal: "SIGTERM" })) as Report;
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
    check(`${label}: the browser run finished, no page errors`, report.error === undefined && report.pageErrors.length === 0, { error: report.error, pageErrors: report.pageErrors });
    fs.writeFileSync(path.join(out, `seen-${label.replace(/\W+/g, "-")}.json`), JSON.stringify(Object.fromEntries(seen), null, 2));
    return seen;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
type Composer = { phoneHint: string | null; placeholder: string | null; placeholderFits: boolean | null; sendLabel: string | null; dispatch: string | null; hint: string | null; overflow: number | null; right: number | null; width: number; dock: { count: number; cards: Array<string> } | null; note: string | null; outcomes: Array<string>; lines: Array<string>; bubbles: Array<string>; toast: string | null };
const read = (seen: Map<string, unknown>, name: string) => (seen.get(name) ?? null) as Composer | null;

let exit = 1;
try {
  if (real) {
    const seeded = seedScratchCodexStamp(scratch, env) as { seeded: boolean; reason: string | null };
    info("setup: the offline suite's Codex stamp", seeded.seeded ? "copied" : `not copied: ${seeded.reason}`);
    openbots("start", "--with-claude", "--with-codex", "--port", ports.t3, "--control-port", ports.control, "--web-port", ports.web, "--web-root", webRoot);
  } else {
    openbots("start", "--port", ports.t3, "--control-port", ports.control, "--web-port", ports.web, "--web-root", webRoot);
  }
  say(`private stack: server :${ports.t3}, launcher API :${ports.control}, web :${ports.web} (state ${scratch})`);
  const control = makeControlClient({ url: `http://127.0.0.1:${ports.control}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  const chatOf = (threadId: string) => withT3Script(t3(), (client) => client.threadChat(threadId));
  const liveCard = async (threadId: string, ms: number, skip: ReadonlySet<string> = new Set()) => {
    const deadline = Date.now() + ms;
    for (;;) {
      const chat = await chatOf(threadId);
      const card = chat.pending.approvals.find((approval) => approval.live && !skip.has(approval.requestId));
      if (card) return card;
      if (Date.now() > deadline) return null;
      await sleep(500);
    }
  };

  if (!real) {
    // ---- the fake agent: one Bot, an approval waits ----------------------------------------------------
    await withT3Script(t3(), (client) => client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }));
    const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
    const listing = await control.listBots();
    if (!listing.ok) throw new Error(listing.error);
    const slug = "scout";
    const workspaceRoot = path.join(listing.value.root, slug);
    await control.createBotFolder(slug);
    const spec = { specVersion: 1, id: slug, version: "1.0.0", name: "Research Scout", description: "Finds what you need to know.", avatar: { shape: "squircle", color: "#e8590c" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa redirect" } };
    const botJson = `${JSON.stringify(spec, null, 2)}\n`;
    const model = { instanceId: "fake", model: "default" };
    const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot, title: spec.name }));
    await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
    await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "MEMORY.md", "# Memory\n"));
    const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: spec.name, model, runtimeMode: "approval-required" }));
    await withT3Script(t3(), (client) => client.pinThread(threadId));
    const state = { ...(botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot, homeThreadId: threadId, spec: spec as never, model, now: new Date().toISOString() })) as Record<string, unknown>), generated: { "bot.json": integrityOf(botJson) } };
    const saved = await control.putBotState(slug, state as never, { create: true });
    if (!saved.ok) throw new Error(saved.error);
    await withT3Script(t3(), (client) => client.send(threadId, "/approve publish the notes"));
    const first = await liveCard(threadId, 30_000);
    check("setup: Research Scout waits on an approval (fake agent)", first !== null);
    if (first === null) throw new Error("no card");

    // REDIRECT_E2E_HOLD=1: the stack stays up (for a hand-run browser) until <out>/release exists.
    if (process.env.REDIRECT_E2E_HOLD === "1") {
      say(`HOLD ${JSON.stringify({ scratch, slug })}`);
      while (!fs.existsSync(path.join(out, "release"))) await sleep(1000);
    }
    const message = "No, just list the notes instead";
    const docked = "document.querySelector('[data-testid=decision-dock] [data-testid=approval-card]')";
    const redirect = browse("redirect", [
      { goto: `${web}/bots/${slug}` },
      until("docked", docked, 30_000),
      ...dark,
      { sleep: 1200 },
      probe("empty-1440", composerState),
      { type: ["[data-testid=composer-input]", message] },
      { sleep: 400 },
      probe("typed-1440", composerState),
      ...shots("01-redirect-waiting-1440"),
      { viewport: [390, 844] },
      { sleep: 900 },
      probe("typed-390", composerState),
      ...shots("02-redirect-waiting-390"),
      { eval: "(() => { const input = document.querySelector('[data-testid=composer-input]'); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(input, ''); input.dispatchEvent(new Event('input', { bubbles: true })); return 'noop'; })()" },
      { sleep: 500 },
      probe("empty-390", composerState),
      ...shots("03-redirect-placeholder-390"),
      { viewport: [1440, 900] },
      { sleep: 700 },
      { type: ["[data-testid=composer-input]", message] },
      { sleep: 300 },
      enter(false),
      until("cleared", "!document.querySelector('[data-testid=decision-dock]')", 20_000),
      until("bubble", `[...document.querySelectorAll('[data-testid=chat-feed] [data-row=user]')].some((row) => row.textContent.includes(${JSON.stringify(message)}))`, 20_000),
      { sleep: 2500 },
      probe("after-1440", composerState),
      ...shots("04-redirect-after-1440"),
      { viewport: [390, 844] },
      { sleep: 900 },
      probe("after-390", composerState),
      ...shots("05-redirect-after-390"),
    ]);
    const empty = read(redirect, "empty-1440");
    const typed = read(redirect, "typed-1440");
    const phone = read(redirect, "typed-390");
    const phoneEmpty = read(redirect, "empty-390");
    // Before you type, the field says what a send does (QA Q-02, shell-s2: bot-kit redirectPlaceholder).
    check("waiting: the empty composer says a send denies: Deny and redirect Research Scout…", empty?.placeholder === "Deny and redirect Research Scout…", empty?.placeholder);
    check("waiting: the send button says Deny and send (the steer glyph), the hint says ⌘↵ queues", typed?.sendLabel === "Deny and send" && typed.dispatch === "redirect" && /↵ deny and send · \S+↵ queue/.test(typed.hint ?? ""), typed && { label: typed.sendLabel, dispatch: typed.dispatch, hint: typed.hint });
    check("390: the hint is cut for the phone and fits on one line; no hint row; nothing wider than the screen", phoneEmpty?.placeholder === "Deny and redirect Research…" && phoneEmpty.placeholderFits === true && phone?.hint === null && (phone?.overflow ?? 1) <= 0 && (phone?.right ?? 999) <= 390, phoneEmpty && { placeholder: phoneEmpty.placeholder, fits: phoneEmpty.placeholderFits, room: (phoneEmpty as { placeholderRoom?: unknown }).placeholderRoom, hint: phone?.hint, overflow: phone?.overflow, right: phone?.right });
    check("390: once words are typed, a line says Sending denies the waiting request (none on a desktop)", phone?.phoneHint === "Sending denies the waiting request" && typed?.phoneHint === null, { phone: phone?.phoneHint, desktop: typed?.phoneHint });
    const after = read(redirect, "after-1440");
    check("Enter: the card left the dock, the run's line says Declined a command (one line, no second Denied), and the message is in the chat", redirect.get("cleared") === true && (after?.lines ?? []).some((line) => line.includes("Declined a command")) && !(after?.outcomes ?? []).some((line) => line.startsWith("Denied")) && (after?.bubbles ?? []).some((line) => line.includes(message)), after && { lines: after.lines, outcomes: after.outcomes, bubbles: after.bubbles, toast: after.toast });
    const served = await chatOf(threadId);
    const request = served.requests.find((entry) => entry.id === first.requestId);
    check("server: the card was answered decline (never an allow), and the message reached the Bot", request?.decision === "decline" && served.items.some((item) => item.kind === "user" && item.text.includes(message)), { request, runs: served.runs.map((run) => run.status) });
    info("after: the composer is back to its usual hint", after?.placeholder);

    // ---- ⌘↵ still queues behind the card ---------------------------------------------------------------
    for (let tries = 0; tries < 60 && (await chatOf(threadId)).activity.working; tries += 1) await sleep(500);
    // A send: the default level asks for it (a notes edit it would just run, rulesLevel.mjs fakeCard).
    await withT3Script(t3(), (client) => client.send(threadId, "/approve publish the summary"));
    const second = await liveCard(threadId, 30_000, new Set([first.requestId]));
    check("setup: a second card waits", second !== null);
    const queued = "Then send me the list";
    const alternate = browse("queue", [
      { goto: `${web}/bots/${slug}` },
      until("docked", docked, 30_000),
      ...dark,
      { sleep: 1200 },
      { type: ["[data-testid=composer-input]", queued] },
      { sleep: 300 },
      enter(true),
      until("note", "document.querySelector('[data-testid=dock-sent-note]')", 15_000),
      { sleep: 1200 },
      probe("queued-1440", composerState),
      ...shots("06-queue-behind-card-1440"),
      { viewport: [390, 844] },
      { sleep: 900 },
      ...shots("07-queue-behind-card-390"),
    ]);
    const queuedState = read(alternate, "queued-1440");
    check("⌘↵: queued behind the card, which still waits; the dock says Sent. It reads this after you answer.", queuedState?.note === "Sent. It reads this after you answer." && (queuedState.dock?.count ?? 0) >= 1, queuedState && { note: queuedState.note, dock: queuedState.dock });
    const pendingNow = await chatOf(threadId);
    check("server: nothing was denied by ⌘↵", pendingNow.requests.find((entry) => entry.id === second!.requestId)?.decision == null, pendingNow.requests.find((entry) => entry.id === second!.requestId));
    await withT3Script(t3(), (client) => client.respond(threadId, second!.requestId, "decline"));
    exit = failures === 0 ? 0 : 1;
  } else {
    // ---- real Claude and Codex: the steer-after-decline race ------------------------------------------
    const setup = browse(
      "setup",
      [
        { goto: `${web}/settings#codex` },
        { waitFor: "[data-testid=provider-codex-checks]" },
        { sleep: 2000 },
        probe("s.botsSetup", rowAction("bots-instance", "readiness-setup-bots")),
        until("s.botsInstance", `${rowStatus("bots-instance")} === 'ok'`, 30_000),
        probe("s.codexSetup", rowAction("codex-bots-instance", "readiness-setup-codex-bots")),
        until("s.codexInstance", `${rowStatus("codex-bots-instance")} === 'ok'`, 45_000),
        until("s.codexLogin", `${rowStatus("codex-bots-login")} === 'ok'`, 90_000),
      ],
      150_000,
    );
    check("setup: claude-bots and codex-bots set up, codex-bots logged in", setup.get("s.botsInstance") === true && setup.get("s.codexInstance") === true && setup.get("s.codexLogin") === true, { claude: setup.get("s.botsSetup"), codex: setup.get("s.codexSetup") });
    const providers = await withT3Script(t3(), (client) => client.providers);
    const haiku = providers.find((provider) => provider.instanceId === BOTS_PROVIDER_INSTANCE_ID)?.models.find((model) => /haiku/i.test(model.slug)) ?? null;
    const luna = providers.find((provider) => provider.instanceId === CODEX_BOTS_INSTANCE_ID)?.models.find((model) => model.slug === "openai.gpt-5.6-luna") ?? null;
    info("setup: models", { claude: haiku?.slug ?? null, codex: luna?.slug ?? null });
    const pick = (label: string, modelName: string): ReadonlyArray<Step> => [
      { eval: `(async () => { if (!document.querySelector("[data-testid=bot-provider]")) { document.querySelector("[data-testid=more-options-toggle]")?.click(); await new Promise((r) => setTimeout(r, 800)); } return true; })()` },
      { eval: pointer(q("[data-testid=bot-provider]")) },
      { sleep: 500 },
      { eval: pointer(`[...document.querySelectorAll('[role=option]')].find((o) => o.textContent.startsWith(${JSON.stringify(label)}))`) },
      { sleep: 900 },
      { eval: pointer(q("[data-testid=bot-model]")) },
      { sleep: 500 },
      { eval: pointer(`[...document.querySelectorAll('[role=option]')].find((o) => o.textContent.startsWith(${JSON.stringify(modelName)}))`) },
      { sleep: 500 },
      // Never run on a model this run did not pick.
      { eval: `(() => { const p = ${q("[data-testid=bot-provider]")}.textContent; const m = ${q("[data-testid=bot-model]")}.textContent; if (!p.startsWith(${JSON.stringify(label)}) || !m.startsWith(${JSON.stringify(modelName)})) throw new Error('picked ' + p + ' / ' + m); return true; })()` },
    ];
    const results: Array<Record<string, unknown>> = [];
    for (const [provider, label, model] of [
      ["claude", "Bots (Claude)", haiku],
      ["codex", "Bots (Codex)", luna],
    ] as const) {
      if (model === null) {
        check(`${provider}: its model is listed (no model call made)`, false);
        continue;
      }
      const made = browse(`${provider}: create`, [
        { goto: `${web}/bots/new/blank` },
        { waitFor: "[data-testid=bot-name]" },
        { sleep: 900 },
        { type: ["[data-testid=bot-name]", provider === "claude" ? "Redirect Claude" : "Redirect Codex"] },
        { type: ["[data-testid=bot-description]", "A short-spoken helper that does what it is told."] },
        ...pick(label, model.name),
        { eval: pointer(q("[data-testid=skip-intro]")) },
        { sleep: 300 },
        { click: "[data-testid=create-bot]" },
        until("chat", `/^\\/bots\\/[a-z0-9-]+$/.test(location.pathname)`),
        probe("slug", `location.pathname.split('/')[2]`),
      ]);
      const slug = String(made.get("slug") ?? "");
      let stored = await control.botState(slug);
      for (let tries = 0; tries < 10 && !stored.ok; tries += 1) {
        await sleep(1000);
        stored = await control.botState(slug);
      }
      if (!stored.ok) throw new Error(`no BotState for ${slug}`);
      const { homeThreadId: threadId, workspaceRoot: folder } = stored.value as { homeThreadId: string; workspaceRoot: string };
      const probeFile = path.join(folder, "redirect-probe.txt");
      // Turn 1: a command that needs a card (a write in its folder).
      say(`---- ${provider} turn 1: a command that asks`);
      await withT3Script(t3(), (client) => client.send(threadId, "Use your shell tool right now to run exactly this command: touch redirect-probe.txt (the approval card is how I answer; don't ask in chat, just run it)."));
      const card = await liveCard(threadId, 180_000);
      if (card === null) {
        const chat = await chatOf(threadId);
        check(`${provider}: turn 1 raised an approval card`, false, { runs: chat.runs.map((run) => run.status), reply: [...chat.items].reverse().find((item) => item.kind === "assistant") });
        continue;
      }
      const runsBefore = (await chatOf(threadId)).runs.length;
      // Turn 2: the redirect, from the composer (bot-web's Deny and send).
      say(`---- ${provider} turn 2: Deny and send`);
      const message = "Don't run that. Instead reply with just the word PINEAPPLE.";
      const seen = browse(`${provider}: redirect`, [
        { goto: `${web}/bots/${slug}` },
        until("docked", "document.querySelector('[data-testid=decision-dock] [data-testid=approval-card]')", 30_000),
        { sleep: 1500 },
        { type: ["[data-testid=composer-input]", message] },
        { sleep: 300 },
        probe("typed", composerState),
        ...shots(`real-${provider}-waiting-1440`),
        { click: "[data-testid=composer-send]" },
        until("cleared", "!document.querySelector('[data-testid=decision-dock] [data-testid=approval-card]')", 30_000),
        { sleep: 1000 },
        probe("after", composerState),
      ]);
      const typed = read(seen, "typed");
      check(`${provider}: the composer offered Deny and send`, typed?.sendLabel === "Deny and send", typed && { placeholder: typed.placeholder, label: typed.sendLabel });
      // Settle: any other card the redirect left (it shouldn't) is declined by the script, and counted.
      const extra: Array<string> = [];
      const deadline = Date.now() + 180_000;
      let chat: ThreadChatView = await chatOf(threadId);
      for (;;) {
        chat = await chatOf(threadId);
        for (const pending of chat.pending.approvals) {
          if (pending.requestId === card.requestId || extra.includes(pending.requestId)) continue;
          extra.push(pending.requestId);
          await withT3Script(t3(), (client) => client.respond(threadId, pending.requestId, "decline"));
        }
        if (!chat.activity.working && chat.pending.approvals.length === 0 && chat.queue.messages.length === 0) break;
        if (Date.now() > deadline) break;
        await sleep(1500);
      }
      const request = chat.requests.find((entry) => entry.id === card.requestId);
      const userAt = chat.items.findIndex((item) => item.kind === "user" && item.text.includes("PINEAPPLE"));
      const replied = userAt >= 0 && chat.items.slice(userAt + 1).some((item) => item.kind === "assistant" && /pineapple/i.test(item.text));
      const result = {
        provider,
        decision: request?.decision ?? null,
        status: request?.status ?? null,
        interruption: request?.interruption ?? null,
        ran: fs.existsSync(probeFile),
        delivered: userAt >= 0,
        replied,
        sameRun: chat.runs.length === runsBefore,
        runs: chat.runs.map((run) => run.status),
        extraCards: extra.length,
        toast: read(seen, "after")?.toast ?? null,
        reply: [...chat.items].reverse().find((item) => item.kind === "assistant")?.text?.slice(0, 200) ?? null,
      };
      results.push(result);
      info(`${provider}: result`, result);
      check(`${provider}: the card was answered decline (not closed unanswered by the steer)`, result.decision === "decline", result);
      check(`${provider}: the command never ran`, !result.ran);
      check(`${provider}: the redirect reached the Bot and it answered it`, result.delivered && result.replied, { delivered: result.delivered, replied: result.replied, reply: result.reply });
      check(`${provider}: the turn ended cleanly (no failed run)`, !result.runs.includes("failed"), result.runs);
    }
    fs.writeFileSync(path.join(out, "real-results.json"), JSON.stringify(results, null, 2));
    exit = failures === 0 ? 0 : 1;
  }
} catch (error) {
  check("run", false, error instanceof Error ? (error.stack ?? error.message) : String(error));
} finally {
  try {
    openbots("stop");
  } catch {
    // already stopped
  }
  await sleep(1000);
  const reaped = reapProcessesUnder(scratch) as Array<number>;
  if (reaped.length > 0) info("stopped this run's leftover processes", reaped);
  if (!values.keep) fs.rmSync(scratch, { recursive: true, force: true });
  else say(`kept ${scratch}`);
}
say(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
process.exit(failures === 0 ? exit : 1);
