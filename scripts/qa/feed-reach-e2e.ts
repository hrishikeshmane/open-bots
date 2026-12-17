#!/usr/bin/env node
// What a person can still reach in a long, fully loaded chat now that the feed renders only the
// rows near the view (bot-web Feed.tsx + useFeedWindow.ts: a far row keeps its wrapper at its
// measured height, marked `data-row-empty`, with no content, or, in a box of far rows drawn as one
// spacer, no element at all: the script reads those rows from the spacer's `data-row-keys` and
// learns their ids by drawing each once). On a PRIVATE stack (this checkout's
// launcher, a scratch state dir, its own ports; 3773/3774 and the shared stack are never touched)
// with the fake agent, in headless Chrome at 1440x900 against the built bot-web:
//
//   seed     one Bot with --turns turns (default 300: about 640 rows): replies with code blocks,
//            lists and tables, a long reply that folds behind "Show more", turns that worked
//            ("Worked for…"), replies that join (two messages of one turn), /approve cards, a
//            question card, a phrase three far-apart replies hold, and two quote replies.
//   1 deep   a message link (`#message=<id>`, lib/messageLink) on a fresh load and in place in the
//            fully loaded chat, and a quote card's jump (lib/cards scrollToMessage): the row lands
//            in view, filled, ringed (`data-attention`) and (links) `data-linked`.
//   2 search the global search (⌘K) for a phrase only old replies hold opens the chat's find on
//            that message: in view, highlighted (`CSS.highlights` chat-find-active), "n of m" with m
//            the messages holding it; older and newer step through matches far apart. And the count
//            for a phrase that crosses Markdown (`**a** b`) is the same wherever the view is.
//   3 ctrl+f Ctrl+F (and Meta+F where the platform is a Mac) opens the app's find, not the
//            browser's; what the browser's would miss (rows emptied far from view).
//   4 keys   ↑ forty times from a focused message: always a message with content, in view, none
//            skipped; a wheel far away keeps the focused row filled and focused; one message in the
//            tab order.
//   5 select a selection from inside message N to inside N+3 survives scrolling away and back.
//   6 hover  a far row, scrolled to, shows its toolbar on hover.
//   7 order  `role="log"` on the scroller; rows in the chat's order (the server's message order).
//   8 state  "Show more" expanded and "Worked for…" opened stay so after scrolling far away and back;
//            a far row's height when it fills equals its placeholder height (code blocks, tables).
//   9 joins  joined bubbles' corners match their marks (theme.css `data-joined` 6px corners) and
//            each row's top margin is the one it had as a placeholder.
//
//   node scripts/ws.mjs build @open-bots/bot-web
//   node scripts/qa/feed-reach-e2e.ts --t3-port 5560 --control-port 5561 --web-port 5562 [--out DIR]
//     [--turns 300] [--state DIR (keeps the seeded Bot between runs; seeded when empty)] [--keep]
//     [--only deep,search,find,keys,select,hover,order,state,joins]
// Exits non-zero when a check fails. Screenshots of failures in --out.
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { withQuote } from "../../packages/bot-kit/src/chat/messageActions.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { integrityOf } from "../../packages/bot-kit/src/domain/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
// @ts-expect-error plain JS helper
import { launchChrome } from "./cdp.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5562" },
    "t3-port": { type: "string", default: "5560" },
    "control-port": { type: "string", default: "5561" },
    out: { type: "string", default: path.join(os.tmpdir(), "feed-reach") },
    turns: { type: "string", default: "300" },
    state: { type: "string" },
    only: { type: "string", default: "deep,search,find,keys,select,hover,order,state,joins" },
    keep: { type: "boolean", default: false },
  },
});
const ports = { web: values["web-port"]!, t3: values["t3-port"]!, control: values["control-port"]! };
for (const port of Object.values(ports)) {
  if (!port || ["3773", "3774", "4773", "4779", "5174"].includes(port)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");
const only = new Set(values.only!.split(","));
const TURNS = Number(values.turns);
const out = path.resolve(values.out!);
fs.mkdirSync(out, { recursive: true });

const state = values.state ? path.resolve(values.state) : fs.mkdtempSync(path.join(os.tmpdir(), "feed-reach-state-"));
fs.mkdirSync(state, { recursive: true });
const scriptDir = path.join(state, "reach-scripts");
const env = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: state, OPEN_BOTS_SERVER_PORT: ports.t3, OPEN_BOTS_CONTROL_PORT: ports.control, OPEN_BOTS_WEB_PORT: ports.web };
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
};
const FAKE = { instanceId: "fake", model: "default" };
const SLUG = "reach-check";

// ---- the chat's content -----------------------------------------------------------------------

/** The phrase three far-apart replies hold (and nothing else in the chat). */
const PHRASE = "heliotrope ledger";
const PHRASE_AT: Record<number, string> = { 30: "alpha", 120: "beta", 210: "gamma" };
/** A phrase that crosses Markdown in one reply (`**copper** lantern`) and is plain in another. */
const CROSSING = "copper lantern";
const CROSSING_AT: Record<number, string> = { 40: "The **copper** lantern list is in out/lanterns.md, sorted by price.", 200: "The copper lantern order shipped this morning." };
const DEEP_AT = 20;
const DEEP_IN_PLACE_AT = 26;
const QUOTE_PLAIN_AT = 12;
const QUOTE_BOLD_AT = 14;
const LONG_AT = 60;
/** Turns that run tools: the fold "Worked for…" (a paged-in old turn has no steps, so one is in the newest page too). */
const WORKED_AT = 70;
const APPROVE_AT = [100, 250];
const QUESTION_AT = 101;
/** Turns of two replies around a command: the second joins the first (theme.css data-joined). */
const joinsAt = (index: number) => (index >= 130 && index <= 170 && index % 3 === 0) || index === 72;

const QUOTE_PLAIN = "Quote target: the venue holds the date until Friday and the deposit is due on the third.";
const QUOTE_BOLD_SOURCE = "**Heads up:** the vendor moved the call to Thursday at ten, and the deck needs the October numbers.";
const QUOTE_BOLD_RENDERED = "Heads up: the vendor moved the call to Thursday at ten, and the deck needs the October numbers.";

const marker = (index: number) => `reach-m${index}`;
function replyText(index: number): string {
  if (index === QUOTE_PLAIN_AT) return `${QUOTE_PLAIN} ${marker(index)}`;
  if (index === QUOTE_BOLD_AT) return `${QUOTE_BOLD_SOURCE} ${marker(index)}`;
  if (index === DEEP_AT) return `Deep link target: the onboarding checklist for the new hire is in out/checklist.md. ${marker(index)}`;
  if (index === DEEP_IN_PLACE_AT) return `Second link target: the travel policy changed on Monday, summary in out/travel.md. ${marker(index)}`;
  if (index === LONG_AT) {
    const paragraphs = Array.from({ length: 36 }, (_, n) => `Section ${n + 1}. The quarterly review covers hiring, the budget and the roadmap; this part lists what changed since last week and who owns the follow-up.`);
    return `${paragraphs.join("\n\n")} ${marker(index)}`;
  }
  const lines = [`Note ${index + 1}: the brief is updated and the two open items are tracked. ${marker(index)}`];
  if (PHRASE_AT[index]) lines.push("", `The ${PHRASE} ${PHRASE_AT[index]} entry is reconciled with the bank statement.`);
  if (CROSSING_AT[index]) lines.push("", CROSSING_AT[index]!);
  if (index % 3 === 1) lines.push("", "I checked the calendar and the inbox first, then compared this week's numbers with last week's; nothing needs you today.");
  if (index % 7 === 2) lines.push("", "- **Mon** planning moved to Thursday", "- **Tue** vendor call, notes attached", "- **Wed** the draft goes out for review", "- **Fri** retro, 30 minutes");
  if (index % 10 === 4) lines.push("", "```ts", `export function step${index}(rows: ReadonlyArray<string>): number {`, "  let total = 0;", "  for (const row of rows) {", "    if (row.trim().length === 0) continue;", "    total += row.length;", "  }", "  return total;", "}", "```");
  if (index % 13 === 6) lines.push("", "| Item | Owner | Due |", "| --- | --- | --- |", "| Deck | Ana | Mon |", "| Budget | Raj | Wed |", "| Venue | Li | Fri |");
  return lines.join("\n");
}
/** The fake agent's script for turn `index` (read from OPEN_BOTS_FAKE_SCRIPT_DIR): the user's message is just `/script reach-<index>`. */
function scriptFor(index: number): unknown {
  if (index === WORKED_AT || index === TURNS - 8) return { chunkMs: 0, steps: [{ run: "ls out", output: "agenda.md\nnotes.md", ms: 60 }, { read: "out/agenda.md", output: "Monday: planning", ms: 60 }, { say: replyText(index) }] };
  if (joinsAt(index)) return { chunkMs: 0, steps: [{ say: `First part of turn ${index + 1}: the numbers are in.` }, { run: "date", output: "Mon Dec 7", ms: 40 }, { say: replyText(index) }] };
  return { chunkMs: 0, steps: [{ say: replyText(index) }] };
}

// ---- seeding ----------------------------------------------------------------------------------

type Seed = { readonly turns: number; readonly threadId: string; readonly messages: ReadonlyArray<{ readonly id: string; readonly role: string; readonly text: string }> };
const seedFile = path.join(state, "reach-seed.json");

let exitCode = 0;
try {
  for (let index = 0; index < TURNS; index += 1) {
    fs.mkdirSync(scriptDir, { recursive: true });
    fs.writeFileSync(path.join(scriptDir, `reach-${index}.json`), JSON.stringify(scriptFor(index)));
  }
  openbots("start", "--port", ports.t3, "--control-port", ports.control, "--web-port", ports.web);
  const t3Url = `http://127.0.0.1:${ports.t3}`;
  let token: { readonly value: string; readonly at: number } | null = null;
  const t3 = () => {
    if (token === null || Date.now() - token.at > 10 * 60_000) token = { value: (JSON.parse(openbots("token", "--json")) as { token: string }).token, at: Date.now() };
    return { url: t3Url, token: token.value };
  };
  const control = makeControlClient({ url: `http://127.0.0.1:${ports.control}`, token: fs.readFileSync(path.join(state, "control", "token"), "utf8").trim() });
  await withT3Script({ url: t3Url, token: (JSON.parse(openbots("token", "--json", "--scope", "providers:manage", "--scope", "orchestration:operate", "--scope", "orchestration:read")) as { token: string }).token }, (client) =>
    client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")], environment: { OPEN_BOTS_FAKE_SCRIPT_DIR: scriptDir } }),
  );
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;

  let seeded: Seed | null = fs.existsSync(seedFile) ? (JSON.parse(fs.readFileSync(seedFile, "utf8")) as Seed) : null;
  if (seeded !== null && seeded.turns !== TURNS) throw new Error(`--state ${state} was seeded with ${seeded.turns} turns, not ${TURNS}`);
  if (seeded === null) {
    const started = Date.now();
    say(`seeding ${TURNS} turns (about ${Math.round(TURNS / 60)} minutes)`);
    const listing = await control.listBots();
    if (!listing.ok) throw new Error(`private control API: ${listing.error}`);
    await control.createBotFolder(SLUG);
    const workspaceRoot = fs.realpathSync(path.join(listing.value.root, SLUG));
    const spec = { specVersion: 1, id: SLUG, version: "1.0.0", name: "Reach Check", description: "Keeps the long chat.", avatar: { shape: "squircle", color: "#4b7be5" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa feed reach" } };
    const botJson = `${JSON.stringify(spec, null, 2)}\n`;
    const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot, title: spec.name }));
    await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
    const threadId = String(await withT3Script(t3(), (client) => client.launchThread({ projectId, title: spec.name, model: FAKE, runtimeMode: "approval-required" })));
    await withT3Script(t3(), (client) => client.pinThread(threadId));
    await withT3Script(t3(), (client) => client.setAutoSettle(threadId, false));
    const botState = { ...(botStateJson(adoptBotState({ slug: SLUG, environmentId, projectId, workspaceRoot, homeThreadId: threadId, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown>), generated: { "bot.json": integrityOf(botJson) } };
    const saved = await control.putBotState(SLUG, botState as never, { create: true });
    if (!saved.ok) throw new Error(`BotState: ${saved.error}`);

    /** Sends `text` and waits for the run to finish (answering a card on the way); `until` names the reply. */
    // The whole chat's messages in order, gathered turn by turn (the view holds only the newest).
    const collected = new Map<string, { readonly id: string; readonly role: string; readonly text: string }>();
    // biome-ignore lint: the chat view's shape is the adapter's; only `pending` is read here.
    const turn = async (text: string, until: (reply: string) => boolean, answer?: (chat: any) => Promise<void>) => {
      await withT3Script(t3(), (client) => client.send(threadId, text));
      const begun = Date.now();
      let answered = false;
      for (;;) {
        if (answer !== undefined && !answered) {
          const chat = await withT3Script(t3(), (client) => client.threadChat(threadId));
          if (chat.pending.approvals.some((approval) => approval.live) || chat.pending.questions.length > 0) {
            await answer(chat);
            answered = true;
          }
        }
        const view = await withT3Script(t3(), (client) => client.thread(threadId));
        const last = view.messages.at(-1);
        // (The view holds only the newest messages: the turn is found by its own message, not by a count.)
        const mine = view.messages.findLastIndex((message) => message.role === "user" && message.text.trim() === text.trim());
        if (!view.running && mine !== -1 && mine < view.messages.length - 1 && last?.role === "assistant" && until(last.text) && (answer === undefined || answered)) {
          for (const message of view.messages) if (!collected.has(message.id)) collected.set(message.id, message);
          return;
        }
        if (Date.now() - begun > 90_000) throw new Error(`a seeded turn did not finish (${text.slice(0, 40)}; run ${view.runStatus}; last ${JSON.stringify(view.messages.slice(-3).map((message) => [message.role, message.text.slice(0, 90)]))})`);
        await sleep(40);
      }
    };
    for (let index = 0; index < TURNS; index += 1) {
      if (APPROVE_AT.includes(index)) {
        await turn("/approve send the weekly report", () => true, async (chat) => {
          const approval = (chat as { pending: { approvals: Array<{ requestId: string; live: boolean }> } }).pending.approvals.find((entry) => entry.live)!;
          await withT3Script(t3(), (client) => client.respond(threadId, approval.requestId, "accept"));
        });
      } else if (index === QUESTION_AT) {
        await turn("/script question", (reply) => reply.includes("Lisbon"), async (chat) => {
          const question = (chat as { pending: { questions: Array<{ requestId: string }> } }).pending.questions[0]!;
          await withT3Script(t3(), (client) => client.answer(threadId, question.requestId, { venue: "Lisbon", notes: "none" }));
        });
      } else await turn(`/script reach-${index}`, (reply) => reply.includes(marker(index)));
      if (index > 0 && index % 50 === 0) say(`  ${index}/${TURNS} turns (${Math.round((Date.now() - started) / 1000)} s)`);
    }
    // Two quote replies at the end (as the composer sends them: lib withQuote), answered by the echo.
    await turn(withQuote("About the venue, please confirm.", QUOTE_PLAIN), () => true);
    await turn(withQuote("And this one: who has the numbers?", QUOTE_BOLD_RENDERED), () => true);
    seeded = { turns: TURNS, threadId, messages: [...collected.values()] };
    fs.writeFileSync(seedFile, `${JSON.stringify(seeded)}\n`, { mode: 0o600 });
    say(`seeded ${collected.size} messages in ${Math.round((Date.now() - started) / 1000)} s`);
  }
  const seed = seeded;
  const idOfReply = (index: number) => seed.messages.find((message) => message.role === "assistant" && message.text.includes(marker(index)))?.id ?? null;
  const serverOrder = new Map(seed.messages.map((message, index) => [message.id, index]));

  // ---- the browser ----------------------------------------------------------------------------

  const web = `http://127.0.0.1:${ports.web}`;
  const pairLink = () => {
    const found = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", ports.web))?.[0];
    if (!found) throw new Error("no pairing link");
    return found;
  };
  // A desktop with a mouse: Tailwind's hover: variants apply only under (hover: hover), which headless Chrome does not report by itself.
  const chrome = await launchChrome({ args: ["--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4"] });
  type Page = Awaited<ReturnType<typeof chrome.newPage>>;
  let shots = 0;
  const shot = async (page: Page, what: string) => {
    shots += 1;
    const file = path.join(out, `${String(shots).padStart(2, "0")}-${what.replace(/[^a-z0-9]+/gi, "-").slice(0, 60)}.png`);
    await page.screenshot(file).catch(() => undefined);
    return file;
  };

  /** In-page helpers (window.__r) and the ring recorder, on every document. */
  const HELPERS = `(() => {
    if (window.__r) return;
    const r = window.__r = {};
    r.feed = () => document.querySelector('[data-testid="main-pane"] [data-testid="chat-feed"]') ?? document.querySelector('[data-testid="chat-feed"]');
    r.rows = () => [...(r.feed()?.querySelectorAll('[data-row-key]') ?? [])];
    r.row = (key) => r.feed()?.querySelector('[data-row-key="' + CSS.escape(key) + '"]') ?? null;
    r.byId = (id) => r.feed()?.querySelector('[data-message-id="' + CSS.escape(id) + '"]') ?? null;
    r.filled = (el) => !!el && !el.hasAttribute('data-row-empty') && el.childElementCount > 0;
    r.inView = (el) => { const feed = r.feed(); if (!feed || !el) return false; const f = feed.getBoundingClientRect(); const b = el.getBoundingClientRect(); return b.height > 0 && b.bottom > f.top + 1 && b.top < f.bottom - 1; };
    r.frames = (n = 2) => new Promise((resolve) => { const step = () => (n-- <= 0 ? resolve() : requestAnimationFrame(step)); step(); });
    r.until = async (fn, ms = 5000) => { const t0 = performance.now(); for (;;) { const v = fn(); if (v) return v; if (performance.now() - t0 > ms) return null; await r.frames(1); } };
    // A box of far rows is drawn as one spacer (useFeedWindow SPACER_ATTR): its rows have no element; their keys are in its data-row-keys.
    r.spacerOf = (key) => [...(r.feed()?.querySelectorAll('[data-feed-spacer]') ?? [])].find((spacer) => (spacer.dataset.rowKeys || '').split(' ').includes(key)) ?? null;
    r.inSpacer = (key) => r.spacerOf(key) !== null;
    // What a row's element said while drawn (its kind, its message id), learned as rows are drawn (r.walk).
    r.known = new Map();
    r.learn = () => { for (const row of r.rows()) r.known.set(row.dataset.rowKey, { kind: row.dataset.row, id: row.dataset.messageId ?? null }); };
    r.walk = async () => { const feed = r.feed(); const back = feed.scrollTop; for (let y = 0; y <= feed.scrollHeight; y += feed.clientHeight * 0.8) { feed.scrollTop = y; await r.frames(3); r.learn(); } feed.scrollTop = back; await r.frames(4); r.learn(); };
    // Every loaded row in the chat's order: drawn, or held by a spacer.
    r.model = () => { r.learn(); const out = []; for (const node of r.feed()?.querySelectorAll('[data-row-key], [data-feed-spacer]') ?? []) { if (node.hasAttribute('data-feed-spacer')) { for (const key of (node.dataset.rowKeys || '').split(' ').filter(Boolean)) out.push({ key, kind: r.known.get(key)?.kind ?? key.split(':')[0], id: r.known.get(key)?.id ?? null, placeholder: true, spacer: true }); } else out.push({ key: node.dataset.rowKey, kind: node.dataset.row, id: node.dataset.messageId ?? null, placeholder: node.hasAttribute('data-row-empty') || node.childElementCount === 0, spacer: false }); } return out; };
    r.keyOfId = (id) => r.model().find((row) => row.id === id)?.key ?? null;
    // Brings a row into the view: a row in a spacer by its place in the spacer, until the window draws it.
    r.bring = async (key) => { if (!r.row(key)) { const spacer = r.spacerOf(key); if (!spacer) return false; const keys = spacer.dataset.rowKeys.split(' '); const feed = r.feed(); feed.scrollTop += spacer.getBoundingClientRect().top - feed.getBoundingClientRect().top + spacer.offsetHeight * (keys.indexOf(key) / keys.length) - feed.clientHeight / 2; await r.until(() => r.row(key), 3000); } return !!r.row(key); };
    r.counts = () => { const rows = r.model(); return { rows: rows.length, placeholders: rows.filter((row) => row.placeholder).length, spacers: r.feed()?.querySelectorAll('[data-feed-spacer]').length ?? 0 }; };
    r.rings = [];
    const watch = () => new MutationObserver((records) => {
      for (const record of records) {
        const el = record.target;
        if (!(el instanceof HTMLElement) || !el.hasAttribute('data-attention')) continue;
        const row = el.closest('[data-row-key]');
        r.rings.push({ key: row?.dataset.rowKey ?? null, connected: el.isConnected, filled: r.filled(row), inView: r.inView(el), onTarget: el.hasAttribute('data-message-target') || el === row, at: Math.round(performance.now()) });
      }
    }).observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['data-attention'] });
    if (document.documentElement) watch(); else document.addEventListener('DOMContentLoaded', watch);
    // A message link's row, frame by frame for 8 s from the load: when it exists, fills, and which element is its bubble.
    r.trace = [];
    r.traceLinked = (id) => {
      r.trace = [];
      const t0 = performance.now();
      const serials = new WeakMap();
      let serial = 0, last = '';
      const sample = () => {
        const row = r.feed()?.querySelector('[data-message-id="' + CSS.escape(id) + '"]');
        const target = row?.querySelector('[data-message-target]');
        if (target && !serials.has(target)) serials.set(target, ++serial);
        const now = row ? (r.filled(row) ? 'filled' : 'empty') + (target ? ' bubble#' + serials.get(target) : '') + (row.hasAttribute('data-linked') ? ' linked' : '') + (r.inView(row) ? ' inView' : '') + (target?.hasAttribute('data-attention') ? ' RING' : '') : 'absent';
        if (now !== last) { r.trace.push(Math.round(performance.now() - t0) + 'ms ' + now); last = now; }
        if (performance.now() - t0 < 8000) requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    };
    const linked = /message=([^&]+)/.exec(location.hash)?.[1];
    if (linked) r.traceLinked(decodeURIComponent(linked));
    // The next keydown's fate, read after the app's own handlers: armed just before a press, so registered after theirs.
    r.armKey = () => { r.lastKey = null; addEventListener('keydown', (event) => { r.lastKey = { key: event.key, prevented: event.defaultPrevented }; }, { once: true }); };
  })()`;
  const ev = async <T>(page: Page, body: string): Promise<T> => JSON.parse((await page.evaluate(`(async () => { ${HELPERS}; const r = window.__r; return JSON.stringify(await (async () => { ${body} })()); })()`)) as string) as T;

  /** Polls `body` (an in-page expression's body returning truthy) from here: for waits longer than one evaluate may take. */
  const waitIn = async (page: Page, body: string, ms: number) => {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      if (await ev<boolean>(page, `return !!(() => { ${body} })();`).catch(() => false)) return true;
      await sleep(200);
    }
    return false;
  };
  async function openChat(options: { readonly mac?: boolean; readonly hash?: string } = {}): Promise<Page> {
    const page = await chrome.newPage({ width: 1440, height: 900 });
    if (options.mac) await page.send("Emulation.setUserAgentOverride", { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36", platform: "MacIntel" });
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: HELPERS });
    await page.goto(pairLink());
    await page.waitFor("[data-testid=app-shell], [data-testid=composer-input]", { timeout: 30_000 }).catch(() => undefined);
    await sleep(1500);
    // A link opened from outside: a new document (the pairing page may already sit on the chat's address, where a hash alone would not reload).
    if (options.hash) await page.goto("about:blank");
    await page.goto(`${web}/bots/${SLUG}${options.hash ?? ""}`);
    for (let tries = 0; tries < 20; tries += 1) {
      if (await page.evaluate(`!!document.querySelector("[data-testid=composer-input]")`)) break;
      await page.evaluate(`window.dispatchEvent(new Event("focus")), document.dispatchEvent(new Event("visibilitychange")), 'noop'`);
      await sleep(1000);
    }
    await page.waitFor("[data-testid=composer-input]", { timeout: 30_000 });
    await sleep(1200);
    return page;
  }
  const key = async (page: Page, name: string, options: { readonly code?: string; readonly keyCode?: number; readonly modifiers?: number } = {}) => {
    const base = { key: name, code: options.code ?? name, windowsVirtualKeyCode: options.keyCode ?? 0, modifiers: options.modifiers ?? 0 };
    await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...base });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
  };
  const mouse = async (page: Page, x: number, y: number, click = false) => {
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    if (!click) return;
    await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
    await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
  };
  const wheel = async (page: Page, deltaY: number, steps: number) => {
    for (let step = 0; step < steps; step += 1) {
      await page.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: 800, y: 450, deltaX: 0, deltaY });
      await sleep(30);
    }
    await sleep(400);
  };
  const centerOf = (page: Page, selectorBody: string) => ev<{ x: number; y: number } | null>(page, `const el = (() => { ${selectorBody} })(); if (!el) return null; const b = el.getBoundingClientRect(); return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + Math.min(b.height / 2, 20)) };`);
  /** Pages to the very top (every row loaded), then back to the bottom. */
  async function loadAll(page: Page) {
    const result = await ev<{ rows: number; ms: number; stuck: boolean }>(
      page,
      `const feed = r.feed(); const t0 = performance.now(); let rows = -1, changedAt = t0;
       for (;;) {
         feed.scrollTop = 0;
         const count = r.rows().length;
         if (count !== rows) { rows = count; changedAt = performance.now(); }
         const more = feed.getAttribute('aria-busy') === 'true' || [...feed.querySelectorAll('button')].some((button) => /earlier/i.test(button.textContent));
         if ((!more && performance.now() - changedAt > 900) || performance.now() - changedAt > 12000 || performance.now() - t0 > 180000) break;
         await r.frames(1);
       }
       return { rows, ms: Math.round(changedAt - t0), stuck: performance.now() - changedAt > 12000 };`,
    );
    await toBottom(page);
    return result;
  }
  const toBottom = (page: Page) => ev(page, `const feed = r.feed(); for (let i = 0; i < 20; i += 1) { feed.scrollTop = feed.scrollHeight; await r.frames(2); } await new Promise((s) => setTimeout(s, 300)); return 0;`);
  /** Every message row's key, its kind and its server id, in DOM order. */
  const keysOf = (page: Page) => ev<Array<{ key: string; kind: string; id: string | null; placeholder: boolean }>>(page, `return r.model();`);
  const rowOfReply = async (page: Page, index: number) => {
    const id = idOfReply(index);
    const rows = await keysOf(page);
    return rows.find((row) => row.id === id) ?? null;
  };
  /** Scrolls the row into the middle of the view and waits for it to fill; its key. */
  const reach = (page: Page, rowKey: string) =>
    ev<{ filled: boolean; ms: number }>(page, `const t0 = performance.now(); await r.bring(${JSON.stringify(rowKey)}); const row = r.row(${JSON.stringify(rowKey)}); row.scrollIntoView({ block: 'center' }); const ok = await r.until(() => r.filled(r.row(${JSON.stringify(rowKey)})), 3000); r.row(${JSON.stringify(rowKey)})?.scrollIntoView({ block: 'center' }); await r.frames(3); return { filled: !!ok, ms: Math.round(performance.now() - t0) };`);

  // The page that loads everything, reused by checks 3 to 9.
  let loadedPage: Page | null = null;
  let loadedInfo: { rows: number; ms: number; stuck: boolean } | null = null;
  /** The placeholders' heights and margins when they were empty (for 8 and 9). */
  let firstSeen: Record<string, { height: number | null; margin: string | null; placeholder: boolean }> = {};
  const loaded = async () => {
    if (loadedPage !== null) return loadedPage;
    loadedPage = await openChat();
    loadedInfo = await loadAll(loadedPage);
    // The ids and kinds of rows that sit in spacers, learned by drawing each once.
    await ev(loadedPage, `await r.walk(); return 0;`);
    firstSeen = await ev(loadedPage, `const seen = {}; for (const key of r.model().filter((row) => row.spacer).map((row) => row.key)) seen[key] = { height: null, margin: null, placeholder: true }; for (const row of r.rows()) seen[row.dataset.rowKey] = { height: row.getBoundingClientRect().height, margin: getComputedStyle(row).marginTop, placeholder: row.hasAttribute('data-row-empty') }; return seen;`);
    const counts = await ev<{ rows: number; placeholders: number }>(loadedPage, `return r.counts();`);
    say(`loaded the whole chat: ${loadedInfo.rows} rows in ${loadedInfo.ms} ms${loadedInfo.stuck ? " (STALLED)" : ""}; ${counts.placeholders} of ${counts.rows} empty at the bottom`);
    check("setup: the whole chat loads and most of it is emptied far from the view", !loadedInfo.stuck && counts.rows > TURNS * 2 && counts.placeholders > counts.rows * 0.7, { ...loadedInfo, ...counts });
    return loadedPage;
  };

  // ---- 1. deep links and quote jumps -------------------------------------------------------------
  if (only.has("deep")) {
    const id = idOfReply(DEEP_AT)!;
    const page = await openChat({ hash: `#message=${encodeURIComponent(id)}` });
    await waitIn(page, `const el = r.byId(${JSON.stringify(id)}); return el && el.hasAttribute('data-linked');`, 30_000);
    const landed = await ev<Record<string, unknown> | null>(
      page,
      `const row = r.byId(${JSON.stringify(id)});
       if (!row || !row.hasAttribute('data-linked')) return null;
       await new Promise((s) => setTimeout(s, 1500));
       const now = r.byId(${JSON.stringify(id)});
       const key = now.dataset.rowKey;
       const rings = r.rings.filter((ring) => ring.key === key);
       return { inView: r.inView(now), filled: r.filled(now), linked: now.hasAttribute('data-linked'), rings: rings.length, ringFilled: rings.some((ring) => ring.filled && ring.onTarget), ringInView: rings.some((ring) => ring.inView), allRings: r.rings.map((ring) => ({ ...ring, key: ring.key === key ? 'THIS' : (ring.key ?? '').slice(0, 40) })), trace: r.trace, ...r.counts() };`,
    );
    if (!landed?.inView || !landed?.filled || !landed?.ringFilled) await shot(page, "1a-deep-link-fresh");
    check("1a: a message link to an old message, opened as a new page, lands in view, filled, ringed and data-linked", !!landed && landed.inView === true && landed.filled === true && landed.linked === true && landed.ringFilled === true && landed.ringInView === true, landed);
    await page.close();

    // The same link followed inside a chat just opened (its row is in a page not loaded yet): a hash change.
    const fresh = await openChat();
    const inOpen = await ev<Record<string, unknown>>(fresh, `r.rings = []; r.traceLinked(${JSON.stringify(id)}); location.hash = 'message=' + encodeURIComponent(${JSON.stringify(id)}); return { loadedBefore: !!r.byId(${JSON.stringify(id)}) };`);
    await waitIn(fresh, `const el = r.byId(${JSON.stringify(id)}); return el && el.hasAttribute('data-linked');`, 30_000);
    const landedOpen = await ev<Record<string, unknown> | null>(
      fresh,
      `const row = r.byId(${JSON.stringify(id)});
       if (!row || !row.hasAttribute('data-linked')) return { linked: false, trace: r.trace };
       await new Promise((s) => setTimeout(s, 1500));
       const now = r.byId(${JSON.stringify(id)});
       const key = now.dataset.rowKey;
       const rings = r.rings.filter((ring) => ring.key === key);
       return { inView: r.inView(now), filled: r.filled(now), linked: now.hasAttribute('data-linked'), ringFilled: rings.some((ring) => ring.filled && ring.onTarget), ringInView: rings.some((ring) => ring.inView), allRings: r.rings.map((ring) => ({ ...ring, key: ring.key === key ? 'THIS' : (ring.key ?? '').slice(0, 40) })), trace: r.trace, ...r.counts() };`,
    );
    if (!landedOpen?.ringFilled) await shot(fresh, "1a2-deep-link-in-open-chat");
    check("1a2: the same link followed in a chat just opened (its row not loaded yet) lands in view, filled, ringed and data-linked", inOpen.loadedBefore === false && !!landedOpen && landedOpen.inView === true && landedOpen.filled === true && landedOpen.linked === true && landedOpen.ringFilled === true && landedOpen.ringInView === true, landedOpen);
    await fresh.close();

    const full = await loaded();
    const inPlaceId = idOfReply(DEEP_IN_PLACE_AT)!;
    const before = await ev<{ placeholder: boolean } | null>(full, `const key = r.keyOfId(${JSON.stringify(inPlaceId)}); const row = r.byId(${JSON.stringify(inPlaceId)}); return row ? { placeholder: row.hasAttribute('data-row-empty') } : key && r.inSpacer(key) ? { placeholder: true, spacer: true } : null;`);
    const inPlace = await ev<Record<string, unknown> | null>(
      full,
      `r.rings = []; location.hash = 'message=' + encodeURIComponent(${JSON.stringify(inPlaceId)});
       const row = await r.until(() => { const el = r.byId(${JSON.stringify(inPlaceId)}); return el && el.hasAttribute('data-linked') ? el : null; }, 10000);
       if (!row) return null;
       await new Promise((s) => setTimeout(s, 1500));
       const now = r.byId(${JSON.stringify(inPlaceId)});
       const rings = r.rings.filter((ring) => ring.key === now.dataset.rowKey);
       return { inView: r.inView(now), filled: r.filled(now), linked: now.hasAttribute('data-linked'), rings: rings.length, ringFilled: rings.some((ring) => ring.filled && ring.onTarget), ringInView: rings.some((ring) => ring.inView) };`,
    );
    if (!inPlace?.inView || !inPlace?.filled || !inPlace?.ringFilled) await shot(full, "1b-deep-link-in-place");
    check("1b: a message link to a far, emptied row of the loaded chat lands in view, filled, ringed and data-linked", before?.placeholder === true && !!inPlace && inPlace.inView === true && inPlace.filled === true && inPlace.linked === true && inPlace.ringFilled === true && inPlace.ringInView === true, { before, after: inPlace });

    // A quote card's jump, from the newest messages to the quoted reply far up.
    for (const [label, at, quote] of [
      ["plain", QUOTE_PLAIN_AT, QUOTE_PLAIN],
      ["starting in bold", QUOTE_BOLD_AT, QUOTE_BOLD_RENDERED],
    ] as const) {
      await toBottom(full);
      const target = await rowOfReply(full, at);
      const jumped = await ev<Record<string, unknown> | null>(
        full,
        `r.rings = [];
         const quoting = r.rows().filter((row) => row.dataset.row === 'user' && r.filled(row)).reverse().find((row) => [...row.querySelectorAll('[data-find-skip] button')].some((button) => button.textContent.includes(${JSON.stringify(quote.slice(0, 30))})));
         const button = quoting && [...quoting.querySelectorAll('[data-find-skip] button')].find((button) => button.textContent.includes(${JSON.stringify(quote.slice(0, 30))}));
         if (!button) return { noQuoteCard: true };
         const wasPlaceholder = r.row(${JSON.stringify(target?.key ?? "")}) ? r.row(${JSON.stringify(target?.key ?? "")}).hasAttribute('data-row-empty') : r.inSpacer(${JSON.stringify(target?.key ?? "")}) || null;
         button.click();
         const ok = await r.until(() => r.rings.find((ring) => ring.key === ${JSON.stringify(target?.key ?? "")}), 4000);
         await new Promise((s) => setTimeout(s, 900));
         const row = r.row(${JSON.stringify(target?.key ?? "")});
         const toast = /isn.t loaded here[^.]*\./.exec(document.body.innerText)?.[0] ?? '';
         return { wasPlaceholder, inView: r.inView(row), filled: r.filled(row), ringed: !!ok, ringFilled: r.rings.some((ring) => ring.key === row?.dataset.rowKey && ring.filled && ring.onTarget), toast };`,
      );
      if (!jumped?.ringFilled || !jumped?.inView) await shot(full, `1c-quote-jump-${label}`);
      check(`1c: a quote card's jump to a far reply (${label}) lands in view, filled and ringed`, !!jumped && jumped.wasPlaceholder === true && jumped.inView === true && jumped.filled === true && jumped.ringFilled === true, jumped);
    }
    await toBottom(full);
  }

  // ---- 2. a search result opens the chat's find on its message ----------------------------------
  if (only.has("search")) {
    const page = await openChat();
    const findState = (expect: string) =>
      ev<Record<string, unknown>>(
        page,
        `const active = CSS.highlights?.get('chat-find-active');
         const ranges = active ? [...active] : [];
         const range = ranges[0] ?? null;
         const node = range?.startContainer ?? null;
         const row = node ? (node.nodeType === 1 ? node : node.parentElement)?.closest('[data-row-key]') : null;
         const box = range?.getBoundingClientRect();
         const feedBox = r.feed()?.getBoundingClientRect();
         const rangeInView = !!box && !!feedBox && box.height > 0 && box.bottom > feedBox.top && box.top < feedBox.bottom;
         return { open: !!document.querySelector('[data-testid=chat-find]'), value: document.querySelector('[data-testid=chat-find-input]')?.value ?? null, count: document.querySelector('[data-testid=chat-find-count]')?.textContent ?? null, ranges: ranges.length, rowKey: row?.dataset.rowKey ?? null, rowHas: !!row && row.textContent.includes(${JSON.stringify(expect)}), rowFilled: r.filled(row), rangeInView, ...r.counts() };`,
      );
    // ⌘K / Ctrl+K: the global search, the phrase, the oldest reply's result.
    await page.evaluate("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', code: 'KeyK', metaKey: /mac/i.test(navigator.platform), ctrlKey: !/mac/i.test(navigator.platform), bubbles: true })), 'noop'");
    await page.waitFor("[data-testid=command-palette] input", { timeout: 10_000 });
    await page.evaluate(`document.querySelector('[data-testid=command-palette] input').focus(), 'noop'`);
    await page.send("Input.insertText", { text: PHRASE });
    await waitIn(page, `return [...document.querySelectorAll('[data-testid=command-palette] [data-slot=command-item]')].some((node) => node.textContent.includes(${JSON.stringify(PHRASE)}));`, 30_000);
    const results = await ev<Array<string>>(page, `return [...document.querySelectorAll('[data-testid=command-palette] [data-slot=command-item]')].map((node) => node.textContent.slice(0, 90));`);
    const clicked = await ev<boolean>(page, `const item = [...document.querySelectorAll('[data-testid=command-palette] [data-slot=command-item]')].find((node) => node.textContent.includes(${JSON.stringify(PHRASE)})); item?.click(); return !!item;`);
    const opened = await waitIn(page, `const h = CSS.highlights?.get('chat-find-active'); const c = document.querySelector('[data-testid=chat-find-count]')?.textContent ?? ''; return h && h.size > 0 && /of/.test(c);`, 30_000);
    await sleep(1200);
    // The search lists a chat's newest match (gamma, 90 turns up): the find opens on it.
    const first = await findState(`${PHRASE} gamma`);
    const total = Number(/of\s+(\d+)/.exec(String(first.count ?? ""))?.[1] ?? NaN);
    if (!(first.rowHas && first.rangeInView)) await shot(page, "2a-search-result");
    say(`  search results: ${JSON.stringify(results)}; now at ${await page.evaluate("location.pathname + location.hash")}`);
    check("2a: the search result (the newest of three old replies, 90 turns up) opens the chat's find on it: in view and highlighted", clicked && opened && first.open === true && first.rowHas === true && first.rowFilled === true && first.rangeInView === true, { results: results.length, ...first });
    check(`2b: the find's count says ${Object.keys(PHRASE_AT).length} matches (the messages that hold "${PHRASE}")`, total === Object.keys(PHRASE_AT).length, { count: first.count });
    // Newer, newer, then older twice: each lands in view and highlighted, on the right reply.
    const steps: Array<Record<string, unknown>> = [];
    for (const [button, expect] of [
      ["older", "beta"],
      ["older", "alpha"],
      ["newer", "beta"],
      ["newer", "gamma"],
    ] as const) {
      const at = await centerOf(page, `return document.querySelector('[data-testid=chat-find-${button}]');`);
      if (at) await mouse(page, at.x, at.y, true);
      await ev(page, `await r.until(() => { const h = CSS.highlights?.get('chat-find-active'); const range = h && [...h][0]; const row = range && (range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement).closest('[data-row-key]'); return row && row.textContent.includes(${JSON.stringify(`${PHRASE} ${expect}`)}); }, 5000); await new Promise((s) => setTimeout(s, 900)); return 0;`);
      const now = await findState(`${PHRASE} ${expect}`);
      steps.push({ button, expect, count: now.count, rowHas: now.rowHas, inView: now.rangeInView, filled: now.rowFilled });
      if (!(now.rowHas && now.rangeInView)) await shot(page, `2c-find-${button}-${expect}`);
    }
    check("2c: the find's older and newer buttons reach each far match: in view and highlighted", steps.every((step) => step.rowHas === true && step.inView === true && step.filled === true), steps);

    // A phrase that crosses Markdown in one reply: the count should not depend on where the view is.
    const loadedSearch = await loaded();
    const countFor = async (where: "bottom" | "top") => {
      await ev(loadedSearch, where === "bottom" ? `const feed = r.feed(); feed.scrollTop = feed.scrollHeight; await r.frames(6); await new Promise((s) => setTimeout(s, 400)); return 0;` : `const row = r.byId(${JSON.stringify(idOfReply(40) ?? "")}); row?.scrollIntoView({ block: 'center' }); await r.frames(6); await new Promise((s) => setTimeout(s, 600)); return 0;`);
      await ev(loadedSearch, `const input = document.querySelector('[data-testid=chat-find-input]'); if (!input) return 0; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(input, ''); input.dispatchEvent(new Event('input', { bubbles: true })); return 0;`);
      if (!(await ev<boolean>(loadedSearch, `return !!document.querySelector('[data-testid=chat-find-input]');`))) {
        await key(loadedSearch, "f", { code: "KeyF", keyCode: 70, modifiers: 2 });
        await loadedSearch.waitFor("[data-testid=chat-find-input]", { timeout: 5000 });
      }
      await loadedSearch.evaluate(`document.querySelector('[data-testid=chat-find-input]').focus(), 'noop'`);
      await loadedSearch.send("Input.insertText", { text: CROSSING });
      await sleep(2500);
      return ev<string | null>(loadedSearch, `return document.querySelector('[data-testid=chat-find-count]')?.textContent ?? null;`);
    };
    const atBottom = await countFor("bottom");
    await key(loadedSearch, "Escape", { keyCode: 27 });
    const atRow = await countFor("top");
    await key(loadedSearch, "Escape", { keyCode: 27 });
    check(`2d: the find's count for "${CROSSING}" (bold in one reply, plain in another) is the same with the view at the bottom and at the bold reply`, atBottom !== null && atBottom === atRow, { atBottom, atTheBoldReply: atRow, messagesHoldingIt: 2 });
    await page.close();
  }

  // ---- 3. Ctrl+F and Meta+F open the app's find --------------------------------------------------
  if (only.has("find")) {
    const page = await loaded();
    await toBottom(page);
    await page.evaluate(`document.querySelector('[data-testid=composer-input]')?.blur(), document.activeElement?.blur?.(), 'noop'`);
    await ev(page, `r.armKey(); return 0;`);
    await key(page, "f", { code: "KeyF", keyCode: 70, modifiers: 2 });
    const ctrl = await ev<Record<string, unknown>>(page, `await r.until(() => document.querySelector('[data-testid=chat-find-input]'), 3000); return { open: !!document.querySelector('[data-testid=chat-find]'), focused: document.activeElement === document.querySelector('[data-testid=chat-find-input]'), prevented: r.lastKey?.prevented ?? null };`);
    await page.evaluate(`document.querySelector('[data-testid=chat-find-input]')?.focus(), 'noop'`);
    await page.send("Input.insertText", { text: PHRASE });
    await sleep(2500);
    const reach = await ev<Record<string, unknown>>(
      page,
      `const feed = r.feed();
       const domText = feed.innerText.toLowerCase();
       const inDom = domText.split(${JSON.stringify(PHRASE)}).length - 1;
       const count = document.querySelector('[data-testid=chat-find-count]')?.textContent ?? null;
       return { count, browserFindWouldSee: inDom, ...r.counts() };`,
    );
    const appTotal = Number(/of\s+(\d+)/.exec(String(reach.count ?? ""))?.[1] ?? NaN);
    check("3a: Ctrl+F in a chat opens the app's own find bar (focused; the browser's find is prevented)", ctrl.open === true && ctrl.focused === true && ctrl.prevented === true, ctrl);
    check(`3b: the app's find counts all ${Object.keys(PHRASE_AT).length} far matches; the browser's own find would see only the rows with content`, appTotal === Object.keys(PHRASE_AT).length, { ...reach, note: `the browser's find searches only text in the DOM: ${String(reach.placeholders)} of ${String(reach.rows)} rows are empty wrappers at the bottom, so it finds ${String(reach.browserFindWouldSee)} of ${Object.keys(PHRASE_AT).length}` });
    await key(page, "Escape", { keyCode: 27 });

    const mac = await openChat({ mac: true });
    await ev(mac, `r.armKey(); return 0;`);
    await key(mac, "f", { code: "KeyF", keyCode: 70, modifiers: 4 });
    const meta = await ev<Record<string, unknown>>(mac, `await r.until(() => document.querySelector('[data-testid=chat-find-input]'), 3000); return { platform: navigator.platform, open: !!document.querySelector('[data-testid=chat-find]'), focused: document.activeElement === document.querySelector('[data-testid=chat-find-input]'), prevented: r.lastKey?.prevented ?? null };`);
    check("3c: Meta+F on a Mac opens the app's own find bar", meta.open === true && meta.focused === true && meta.prevented === true, meta);
    await mac.close();
  }

  // ---- 4. the keyboard ---------------------------------------------------------------------------
  if (only.has("keys")) {
    const page = await loaded();
    await toBottom(page);
    const start = await ev<Record<string, unknown> | null>(page, `const el = r.feed().querySelector('[data-message-row][tabindex="0"]'); if (!el) return null; el.focus(); window.__focusEl = el; await r.frames(3); return { key: el.closest('[data-row-key]').dataset.rowKey, focused: document.activeElement === el };`);
    const presses: Array<Record<string, unknown>> = [];
    for (let press = 0; press < 40; press += 1) {
      await key(page, "ArrowUp", { keyCode: 38 });
      await sleep(60);
      presses.push(
        await ev<Record<string, unknown>>(
          page,
          `await r.frames(2);
           const el = document.activeElement;
           const row = el?.closest?.('[data-row-key]') ?? null;
           const prev = window.__focusEl?.closest?.('[data-row-key]') ?? null;
           let skipped = 0;
           if (row && prev && row !== prev) { let node = row.nextElementSibling; while (node && node !== prev) { if ((node.dataset.row === 'user' || node.dataset.row === 'assistant') && (node.hasAttribute('data-row-empty') || node.querySelector('[data-message-row]'))) skipped += 1; node = node.nextElementSibling; } }
           const moved = row !== prev;
           window.__focusEl = el;
           return { message: !!el?.matches?.('[data-message-row]'), filled: r.filled(row), inView: r.inView(el), moved, skipped, key: row?.dataset.rowKey ?? null };`,
        ),
      );
    }
    const bad = presses.filter((entry) => !entry.message || !entry.filled || !entry.inView || !entry.moved || (entry.skipped as number) > 0);
    if (bad.length > 0) await shot(page, "4a-arrow-up");
    check("4a: ArrowUp x40 from the message in the tab order (Tab into the chat): always a message with content, scrolled into view, none skipped", start !== null && bad.length === 0, { start, presses: presses.length, bad: bad.slice(0, 5) });
    const tabBefore = await ev<number>(page, `return r.feed().querySelectorAll('[data-message-row][tabindex="0"]').length;`);
    await wheel(page, 1200, 25);
    const away = await ev<Record<string, unknown>>(page, `await r.frames(4); const el = window.__focusEl; const row = el?.closest('[data-row-key]'); return { same: document.activeElement === el, connected: !!el?.isConnected, filled: r.filled(row), inView: r.inView(el), tabStops: r.feed().querySelectorAll('[data-message-row][tabindex="0"]').length, ...r.counts() };`);
    check("4b: after the wheel takes the view far away, the focused row keeps its content and the focus", away.same === true && away.connected === true && away.filled === true && away.inView === false, away);
    check("4c: one message in the tab order (before and after the wheel)", tabBefore === 1 && away.tabStops === 1, { before: tabBefore, after: away.tabStops });
    // Home and End on a message (messageRoving.ts): the chat's first and last messages, not the first and last with content.
    const ends: Array<Record<string, unknown>> = [];
    for (const [name, code] of [
      ["Home", 36],
      ["End", 35],
    ] as const) {
      await page.evaluate(`window.__focusEl?.focus(), 'noop'`);
      await key(page, name, { keyCode: code });
      await sleep(300);
      ends.push(
        await ev<Record<string, unknown>>(
          page,
          `await r.frames(4); const messages = r.rows().filter((row) => row.dataset.row === 'user' || row.dataset.row === 'assistant'); const want = ${name === "Home" ? "messages[0]" : "messages.at(-1)"}; const el = document.activeElement; const row = el?.closest?.('[data-row-key]'); window.__focusEl = el; return { key: ${JSON.stringify(name)}, landed: row?.dataset.rowKey ?? null, want: want?.dataset.rowKey ?? null, wantWasEmpty: want?.hasAttribute('data-row-empty') ?? null, filled: r.filled(row), inView: r.inView(el) };`,
        ),
      );
    }
    check("4d: Home and End on a message go to the chat's first and last messages, in view and filled", ends.every((entry) => entry.landed === entry.want && entry.filled === true && entry.inView === true), ends);
    await page.evaluate(`document.activeElement?.blur?.(), 'noop'`);
  }

  // ---- 5. a selection across four messages ------------------------------------------------------
  if (only.has("select")) {
    const page = await loaded();
    await ev(page, `const feed = r.feed(); feed.scrollTop = feed.scrollHeight * 0.4; await r.frames(6); await new Promise((s) => setTimeout(s, 500)); return 0;`);
    const made = await ev<Record<string, unknown> | null>(
      page,
      `const messages = r.rows().filter((row) => (row.dataset.row === 'user' || row.dataset.row === 'assistant') && r.filled(row) && r.inView(row) && row.querySelector('[data-find-text]'));
       const four = messages.slice(0, 4);
       if (four.length < 4) return null;
       const texts = (row) => { const walker = document.createTreeWalker(row.querySelector('[data-find-text]'), NodeFilter.SHOW_TEXT, { acceptNode: (node) => node.textContent.trim().length > 3 ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP }); const nodes = []; while (walker.nextNode()) nodes.push(walker.currentNode); return nodes; };
       const firstNode = texts(four[0])[0];
       const lastNode = texts(four[3]).at(-1);
       const range = document.createRange();
       range.setStart(firstNode, 2);
       range.setEnd(lastNode, lastNode.textContent.length - 2);
       const selection = getSelection();
       selection.removeAllRanges();
       selection.addRange(range);
       await r.frames(3);
       window.__selKeys = four.map((row) => row.dataset.rowKey);
       const pieces = four.map((row, i) => { const t = row.querySelector('[data-find-text]').textContent.trim(); return i === 0 ? t.slice(4, 24) : i === 3 ? t.slice(0, 12) : t.slice(0, 20); });
       return { keys: window.__selKeys, pieces, text: selection.toString() };`,
    );
    await wheel(page, 1000, 12);
    const whileAway = await ev<Record<string, unknown>>(page, `return { filled: window.__selKeys.map((key) => r.filled(r.row(key))), inView: window.__selKeys.some((key) => r.inView(r.row(key))), collapsed: getSelection().isCollapsed };`);
    await ev(page, `r.row(window.__selKeys[0]).scrollIntoView({ block: 'center' }); await r.frames(6); await new Promise((s) => setTimeout(s, 500)); return 0;`);
    const back = await ev<string>(page, `return getSelection().toString();`);
    const pieces = (made?.pieces ?? []) as Array<string>;
    let at = 0;
    const inOrder = pieces.every((piece) => {
      const found = back.indexOf(piece, at);
      if (found === -1) return false;
      at = found + piece.length;
      return true;
    });
    check("5: a selection from inside message N to inside N+3 holds all four messages' text, in order, after scrolling away and back", made !== null && back === made.text && inOrder && back.length > 0, { keys: made?.keys, chars: [String(made?.text ?? "").length, back.length], inOrder, whileAway });
    await page.evaluate(`getSelection().removeAllRanges(), 'noop'`);
  }

  // ---- 6. hover actions on a far row ------------------------------------------------------------
  if (only.has("hover")) {
    const page = await loaded();
    await toBottom(page);
    const results: Array<Record<string, unknown>> = [];
    // A near row first (never emptied): the control for how hover is driven here.
    for (const kind of ["near", "assistant", "user"]) {
      const target = kind === "near" ? (await keysOf(page)).filter((row) => row.kind === "assistant" && !row.placeholder).at(-2) : (await keysOf(page)).filter((row) => row.kind === kind && row.placeholder).at(-40);
      if (!target) {
        results.push({ kind, none: true });
        continue;
      }
      const reached = await reach(page, target.key);
      const at = await centerOf(page, `return r.row(${JSON.stringify(target.key)})?.querySelector('[data-message-target]');`);
      if (at) {
        await mouse(page, 5, 5);
        await mouse(page, at.x, at.y);
        await sleep(150);
        // The tray mounts on the pointer's arrival; a second move lets the browser re-hit-test :hover.
        await mouse(page, at.x + 2, at.y + 1);
      }
      await sleep(400);
      results.push({ kind, ...reached, ...(await ev<Record<string, unknown>>(page, `const bar = r.row(${JSON.stringify(target.key)})?.querySelector('[data-testid=message-toolbar]'); const group = bar?.closest('[class~="group/message"]'); const hit = document.elementFromPoint(${at?.x ?? 0}, ${at?.y ?? 0}); return { toolbar: !!bar, opacity: bar ? getComputedStyle(bar).opacity : null, groupHovered: group?.matches(':hover') ?? null, hitInRow: !!hit && !!r.row(${JSON.stringify(target.key)})?.contains(hit), hoverMedia: matchMedia('(hover: hover)').matches };`)) });
    }
    if (results.some((entry) => entry.opacity !== "1")) await shot(page, "6-hover-toolbar");
    check("6: hovering a far row after scrolling to it shows its toolbar (a reply and your message)", results.every((entry) => entry.filled === true && entry.toolbar === true && entry.opacity === "1"), results);
    await mouse(page, 5, 5);
  }

  // ---- 7. role="log" and the rows' order --------------------------------------------------------
  if (only.has("order")) {
    const page = await loaded();
    const shape = await ev<Record<string, unknown>>(page, `const feed = r.feed(); const rows = r.rows(); const parents = new Set(rows.map((row) => row.parentElement)); const root = feed.firstElementChild; const stray = [...parents].filter((parent) => parent !== root && !(parent.hasAttribute('data-feed-chunk') && parent.parentElement === root)).length; let monotonic = true; let last = -Infinity; for (const row of rows) { const top = row.getBoundingClientRect().top; if (top < last - 0.5) monotonic = false; last = top; } return { role: feed.getAttribute('role'), parents: parents.size, stray, monotonic };`);
    const rows = await keysOf(page);
    const ids = rows.flatMap((row) => (row.id !== null && serverOrder.has(row.id) ? [serverOrder.get(row.id)!] : []));
    const ordered = ids.every((value, index) => index === 0 || value > ids[index - 1]!);
    check('7a: role="log" stays on the scroller', shape.role === "log", shape);
    check("7b: rows are in the chat's order (DOM order = the server's message order; tops grow; every row in the content root or one of its boxes)", ordered && shape.monotonic === true && shape.stray === 0 && ids.length > TURNS, { withIds: ids.length, rows: rows.length, ordered, ...shape });
  }

  // ---- 8. state that lives in a row, and heights ------------------------------------------------
  if (only.has("state")) {
    const page = await loaded();
    // Show more.
    const long = await rowOfReply(page, LONG_AT);
    let showMore: Record<string, unknown> = { found: false };
    if (long) {
      await reach(page, long.key);
      await ev(page, `r.row(${JSON.stringify(long.key)}).querySelector('[data-testid=assistant-message-more]')?.scrollIntoView({ block: 'center' }); await r.frames(3); return 0;`);
      const at = await centerOf(page, `return r.row(${JSON.stringify(long.key)})?.querySelector('[data-testid=assistant-message-more]');`);
      if (at) await mouse(page, at.x, at.y, true);
      await sleep(500);
      const opened = await ev<Record<string, unknown>>(page, `const row = r.row(${JSON.stringify(long.key)}); const button = row.querySelector('[data-testid=assistant-message-more]'); return { label: button?.textContent ?? null, expanded: button?.getAttribute('aria-expanded') ?? null, height: row.getBoundingClientRect().height };`);
      await ev(page, `const feed = r.feed(); feed.scrollTop = Math.min(feed.scrollHeight, feed.scrollTop + feed.clientHeight * 5); await r.frames(8); await new Promise((s) => setTimeout(s, 600)); return 0;`);
      const away = await ev<Record<string, unknown>>(page, `const row = r.row(${JSON.stringify(long.key)}); return { inView: r.inView(row), filled: r.filled(row) };`);
      await ev(page, `r.row(${JSON.stringify(long.key)}).scrollIntoView({ block: 'start' }); await r.frames(8); await new Promise((s) => setTimeout(s, 500)); return 0;`);
      const after = await ev<Record<string, unknown>>(page, `const row = r.row(${JSON.stringify(long.key)}); const button = row.querySelector('[data-testid=assistant-message-more]'); return { label: button?.textContent ?? null, expanded: button?.getAttribute('aria-expanded') ?? null, height: row.getBoundingClientRect().height };`);
      showMore = { found: !!at, opened, away, after };
    }
    const sm = showMore as { found: boolean; opened?: { expanded: string; height: number }; after?: { expanded: string; height: number } };
    check('8a: a long reply expanded with "Show more", scrolled 5 screens away and back, is still expanded at the same height', sm.found && sm.opened?.expanded === "true" && sm.after?.expanded === "true" && Math.abs((sm.after?.height ?? 0) - (sm.opened?.height ?? -9)) <= 1, showMore);

    // Worked for… up the chat (the oldest fold: paged-in turns have none, so the one in the newest page).
    const worked = await ev<string | null>(page, `const rows = r.rows().filter((row) => row.dataset.row === 'worked'); const kinds = [...new Set(r.rows().map((row) => row.dataset.row))]; window.__kinds = kinds; return rows[0]?.dataset.rowKey ?? null;`);
    let workedResult: Record<string, unknown> = { found: false, kinds: await ev(page, `return window.__kinds;`) };
    if (worked) {
      await reach(page, worked);
      const at = await centerOf(page, `return r.row(${JSON.stringify(worked)})?.querySelector('[data-testid=worked-toggle]');`);
      if (at) await mouse(page, at.x, at.y, true);
      await sleep(600);
      const opened = await ev<Record<string, unknown>>(page, `const row = r.row(${JSON.stringify(worked)}); return { expanded: row.querySelector('[data-testid=worked-toggle]')?.getAttribute('aria-expanded') ?? null, steps: !!row.querySelector('[data-testid=step-list]') || !!row.nextElementSibling?.querySelector?.('[data-testid=step-list]') };`);
      await ev(page, `const feed = r.feed(); feed.scrollTop = Math.min(feed.scrollHeight, feed.scrollTop + feed.clientHeight * 5); await r.frames(8); await new Promise((s) => setTimeout(s, 600)); return 0;`);
      const away = await ev<Record<string, unknown>>(page, `const row = r.row(${JSON.stringify(worked)}); return { inView: r.inView(row), filled: r.filled(row) };`);
      await reach(page, worked);
      await sleep(300);
      const after = await ev<Record<string, unknown>>(page, `const row = r.row(${JSON.stringify(worked)}); return { expanded: row.querySelector('[data-testid=worked-toggle]')?.getAttribute('aria-expanded') ?? null, steps: !!row.querySelector('[data-testid=step-list]') || !!row.nextElementSibling?.querySelector?.('[data-testid=step-list]') };`);
      workedResult = { found: !!at, key: worked, opened, away, after };
    }
    const wr = workedResult as { found: boolean; opened?: { expanded: string }; after?: { expanded: string } };
    check('8b: a "Worked for…" fold opened far up stays open after scrolling 5 screens away and back', wr.found && wr.opened?.expanded === "true" && wr.after?.expanded === "true", workedResult);

    // Heights: far rows with code blocks or tables, placeholder height vs filled height.
    await toBottom(page);
    const candidates = await ev<Array<{ key: string; height: number }>>(page, `return r.rows().filter((row) => row.hasAttribute('data-row-empty') && row.dataset.row === 'assistant').map((row) => ({ key: row.dataset.rowKey, id: row.dataset.messageId ?? null, height: parseFloat(row.style.height) }));`);
    const rich = new Set(seed.messages.filter((message) => message.role === "assistant" && (message.text.includes("```") || message.text.includes("| --- |"))).map((message) => message.id));
    const picked = (candidates as Array<{ key: string; id?: string | null; height: number }>).filter((row) => row.id && rich.has(row.id)).slice(-12);
    const jumps: Array<Record<string, unknown>> = [];
    for (const row of picked) {
      const measured = await ev<Record<string, unknown>>(page, `const row = r.row(${JSON.stringify(row.key)}); const before = row.getBoundingClientRect().height; row.scrollIntoView({ block: 'center' }); await r.until(() => r.filled(r.row(${JSON.stringify(row.key)})), 3000); await r.frames(4); const now = r.row(${JSON.stringify(row.key)}); return { before, after: now.getBoundingClientRect().height, filled: r.filled(now), pre: !!now.querySelector('pre'), table: !!now.querySelector('table') };`);
      jumps.push({ key: row.key, ...measured });
    }
    const off = jumps.filter((entry) => !entry.filled || Math.abs((entry.after as number) - (entry.before as number)) > 2);
    check("8c: far rows with code blocks or tables fill at their placeholder height (within 2 px)", jumps.length >= 6 && off.length === 0, { measured: jumps.length, off: off.slice(0, 6), sample: jumps.slice(0, 3) });
  }

  // ---- 9. joined bubbles and margins ------------------------------------------------------------
  if (only.has("joins")) {
    const page = await loaded();
    const first = await rowOfReply(page, 140);
    if (first) await reach(page, first.key);
    await sleep(400);
    const sample = await ev<{ rows: Array<Record<string, unknown>> }>(
      page,
      `const rows = r.rows();
       const start = rows.findIndex((row) => r.inView(row));
       const thirty = rows.slice(Math.max(0, start - 5), Math.max(0, start - 5) + 30);
       const out = thirty.map((row) => {
         const target = row.querySelector('[data-message-target]');
         const style = target ? getComputedStyle(target) : null;
         return { key: row.dataset.rowKey, kind: row.dataset.row, filled: r.filled(row), joined: row.hasAttribute('data-joined'), joinsNext: row.hasAttribute('data-joins-next'), margin: getComputedStyle(row).marginTop, radii: style ? { ss: style.borderStartStartRadius, se: style.borderStartEndRadius, es: style.borderEndStartRadius, ee: style.borderEndEndRadius } : null };
       });
       return { rows: out };`,
    );
    // Each kind's own corners, from its rows that join nothing on that corner (the most common value).
    const all = await ev<Array<{ kind: string; joined: boolean; joinsNext: boolean; radii: Record<string, string> | null }>>(page, `return r.rows().filter((row) => r.filled(row)).map((row) => { const t = row.querySelector('[data-message-target]'); const s = t ? getComputedStyle(t) : null; return { kind: row.dataset.row, joined: row.hasAttribute('data-joined'), joinsNext: row.hasAttribute('data-joins-next'), radii: s ? { ss: s.borderStartStartRadius, se: s.borderStartEndRadius, es: s.borderEndStartRadius, ee: s.borderEndEndRadius } : null }; });`);
    const marked = (kind: string, corner: string, row: { joined: boolean; joinsNext: boolean }) =>
      kind === "assistant" ? (corner === "ss" && row.joined) || (corner === "es" && row.joinsNext) : kind === "user" ? (corner === "se" && row.joined) || (corner === "ee" && row.joinsNext) : false;
    const base = (kind: string, corner: string) => {
      const counts = new Map<string, number>();
      for (const row of all) if (row.kind === kind && row.radii && !marked(kind, corner, row)) counts.set(row.radii[corner]!, (counts.get(row.radii[corner]!) ?? 0) + 1);
      return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    };
    const wrong: Array<Record<string, unknown>> = [];
    let compared = 0;
    let joinedSeen = 0;
    for (const row of sample.rows as Array<{ key: string; kind: string; filled: boolean; joined: boolean; joinsNext: boolean; margin: string; radii: Record<string, string> | null }>) {
      const seen = firstSeen[row.key];
      if (seen && seen.placeholder && seen.margin !== null && seen.margin !== row.margin) wrong.push({ key: row.key, margin: [seen.margin, row.margin] });
      if (!row.filled || row.radii === null || (row.kind !== "assistant" && row.kind !== "user")) continue;
      compared += 1;
      if (row.joined || row.joinsNext) joinedSeen += 1;
      for (const corner of ["ss", "se", "es", "ee"]) {
        const expected = marked(row.kind, corner, row) ? "6px" : base(row.kind, corner);
        if (row.radii[corner] !== expected) wrong.push({ key: row.key, corner, got: row.radii[corner], expected });
      }
    }
    const wasEmpty = (sample.rows as Array<{ key: string }>).filter((row) => firstSeen[row.key]?.placeholder).length;
    check("9: for 30 consecutive rows mid-chat, each filled bubble's corners match its join marks, and each row's top margin is the one it had as a placeholder", sample.rows.length === 30 && compared >= 10 && joinedSeen >= 2 && wasEmpty >= 20 && wrong.length === 0, { rows: sample.rows.length, bubbles: compared, joined: joinedSeen, wereEmptyAtLoad: wasEmpty, wrong: wrong.slice(0, 6) });
  }

  if (loadedPage !== null) await (loadedPage as Page).close();
  await chrome.close();
} catch (error) {
  exitCode = 1;
  say(`FAIL ${error instanceof Error ? error.stack : String(error)}`);
} finally {
  try {
    openbots("stop");
  } catch {
    // already stopped
  }
  if (!values.keep && !values.state) removeState(state);
}
const failed = checks.filter((entry) => !entry.ok).length;
say(JSON.stringify({ checks: checks.length, failed }));
process.exit(failed > 0 || exitCode !== 0 ? 1 : 0);
