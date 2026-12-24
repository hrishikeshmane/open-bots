#!/usr/bin/env node
// Settled side chats after T3's shellOlderSettled (research 29 §3 R6; T3 #24723/#24648), end to end on
// a PRIVATE throwaway server (this checkout's launcher, a scratch state dir, its own ports; the
// shared stack is never touched) with the fake agent, in headless Chrome against the built bot-web.
//
// bot-web's shell opts in to `omitOlderSettled`: the server keeps the 25 newest settled top-level
// chats across the whole server (plus pinned, snoozed and live ones) and only counts the rest per
// project (`olderSettled.counts`). This run measures what that does to a Bot with many side chats:
//   - Bot A (pinned home chat, auto-settle off) gets 30 side chats recorded the way bot-web records
//     them (BotState chatThreadIds before they exist), each a real chat in its project with one
//     fake-agent turn, then all 30 settled (`thread.settle`, back-dated one second apart: #01 oldest);
//   - Bot B has no side chats;
//   - at 1440x900: (a) both Bots on Home, (b) Bot A's Chats list (the Bot panel's Library) and how many side
//     chats it shows, (c) ⌘K for the oldest side chat's title (and its message), (d) the oldest side
//     chat opened by its URL; plus the opted-in shell's own view (`olderSettled`) through the API.
// The Bots-on-Home and home-chat checks must pass; the side-chat count is asserted as observed.
// Screenshots of the Chats list at 1440 and 390, dark.
//
//   node scripts/qa/settled-chats-e2e.ts [--t3-port 4921 --control-port 4922 --web-port 5321] [--out DIR] [--keep]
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
import { chatPathSegment } from "../../packages/bot-kit/src/bots/chats.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { newId } from "../../packages/t3-adapter/src/uuid.ts";
import { removeState } from "./removeState.mjs";
import { devRoot } from "../lib/ownHome.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5321" },
    "t3-port": { type: "string", default: "4921" },
    "control-port": { type: "string", default: "4922" },
    out: { type: "string", default: path.join(devRoot(), "runs/build-wp0-bump/shots/r6") },
    keep: { type: "boolean", default: false },
  },
});
const RESERVED = ["3773", "3774", "4773", "4779", "5174", "4983", "4989", "5384", "5083", "5089", "5484", "5284"];
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (RESERVED.includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; the rest other stacks')`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");

const SIDE_CHATS = 30;
const KEPT = 25; // T3's NEWEST_SETTLED_KEPT (apps/server/src/orchestration-v2/ShellStream.ts)
const pad = (n: number) => String(n).padStart(2, "0");
const titleOf = (n: number) => `Quarterly ledger ${pad(n)}`;
const messageOf = (n: number) => `Please file receipt batch ${pad(n)} for the auditors`;

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "settled-chats-e2e-state-"));
const env = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]! };
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const say = (text: string) => process.stdout.write(`${text}\n`);
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
};
/** A measurement, not a pass/fail: printed and kept in observed.json. */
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
const press = (target: string): Step => ({
  eval: `(() => { const el = ${target}; if (!el) return 'noop'; const o = { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse', isPrimary: true }; for (const [C, t] of [[PointerEvent, 'pointerdown'], [MouseEvent, 'mousedown'], [PointerEvent, 'pointerup'], [MouseEvent, 'mouseup'], [MouseEvent, 'click']]) el.dispatchEvent(new C(t, o)); return 'noop'; })()`,
});
const until = (expression: string, ms = 20_000): Step => ({
  eval: `new Promise((resolve) => { const t0 = Date.now(); const tick = () => { if (${expression} || Date.now() - t0 > ${ms}) resolve('noop'); else setTimeout(tick, 200); }; tick(); })`,
});
const json = (label: string, body: string): Step => ({ eval: `JSON.stringify({ label: ${JSON.stringify(label)}, value: (() => { ${body} })() })` });
const dark = [{ dark: true }, { eval: "document.documentElement.classList.toggle('dark', true), 'noop'" }];
const palette: Step = { eval: "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', code: 'KeyK', metaKey: /mac/i.test(navigator.platform), ctrlKey: !/mac/i.test(navigator.platform), bubbles: true })), 'noop'" };
const clearPalette: Step = { eval: "(() => { const input = document.querySelector('[data-testid=command-palette] input'); if (input) { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(input, ''); input.dispatchEvent(new Event('input', { bubbles: true })); } return 'noop'; })()" };
const paletteState = (label: string) =>
  json(
    label,
    `const popup = document.querySelector('[data-testid=command-palette]');
     const groups = [...(popup?.querySelectorAll('[data-slot=command-group]') ?? [])].map((group) => ({ label: group.querySelector('[data-slot=command-group-label]')?.textContent ?? '', items: [...group.querySelectorAll('[data-slot=command-item]')].map((item) => item.textContent) }));
     return { groups, empty: popup?.querySelector('[data-testid=palette-empty]')?.textContent ?? null, status: popup?.querySelector('[data-testid=palette-status]')?.textContent ?? null };`,
  );
/** A side chat with its message: its title shows a while before it, over "Loading the conversation" (and a chat being left still shows its own message). */
const sideChatOpens = until("(document.querySelector('[data-testid=side-chat-title]') && document.querySelector('[data-testid=user-message]')) || document.querySelector('[data-testid=chat-missing]')");
/** Waits for the palette's search to finish (a result naming `text`, an empty state, or the timeout). */
const paletteSettles = (text: string, ms = 15_000) => until(`(() => { const p = document.querySelector('[data-testid=command-palette]'); return !!p && (p.textContent.includes(${JSON.stringify(text)}) && !p.querySelector('[data-testid=palette-status]')?.textContent?.match(/Searching/i)); })()`, ms);
/**
 * The Chats list: Details › Library › Chats opens it as a sub-page of the Bot panel, and so do All
 * chats… and the /bots/<slug>/edit?section=chats deep link (shell-s3: the Library tab became a group
 * of Details whose rows open sub-pages).
 */
const LIBRARY_CHATS = "[data-testid=details-pane] [data-testid=bot-panel-subpage][data-page=chats] [data-testid=details-chats]";
/** Bot A's Chats list: every row, and the "Show all N" button. */
const chatsState = json(
  "chats",
  `const rows = [...document.querySelectorAll('[data-testid=details-chats] [data-testid=chat-row]')].map((row) => ({ thread: row.getAttribute('data-thread'), home: row.hasAttribute('data-home'), archived: row.hasAttribute('data-archived'), text: row.querySelector('[data-testid=chat-open]')?.textContent ?? null }));
   return { rows, showAll: document.querySelector('[data-testid=chats-all]')?.textContent ?? null, archivedToggle: document.querySelector('[data-testid=chats-archived-toggle]')?.textContent ?? null };`,
);

async function browse(name: string, steps: ReadonlyArray<Step>): Promise<Map<string, unknown>> {
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  const file = path.join(scratch, `steps-${name}.json`);
  fs.writeFileSync(file, JSON.stringify([{ goto: link }, { waitFor: "[data-testid=app-shell]" }, { sleep: 1_500 }, ...steps]), { mode: 0o600 });
  const stdout = await new Promise<string>((resolve) => {
    const child = spawn("nice", ["-n", "10", process.execPath, path.join(repo, "scripts/qa/browser.mjs"), "--steps", file, "--timeout", "90000"], { stdio: ["ignore", "pipe", "inherit"] });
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

let exitCode = 0;
try {
  openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!);
  const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
  let cached: { readonly token: string; readonly at: number } | null = null;
  const t3 = (...scopes: Array<string>) => {
    if (scopes.length > 0) return { url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token };
    if (cached === null || Date.now() - cached.at > 10 * 60_000) cached = { token: (JSON.parse(openbots("token", "--json")) as { token: string }).token, at: Date.now() };
    return { url: t3Url, token: cached.token };
  };
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) =>
    client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }),
  );
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);

  const idle = async (threadId: string, text: string) => {
    const started = Date.now();
    for (;;) {
      const view = await withT3Script(t3(), (client) => client.thread(threadId));
      const last = view.messages.findLast((message) => message.role === "user")?.text ?? null;
      if (!view.running && last === text && view.messages.some((message) => message.role === "assistant")) return view;
      if (Date.now() - started > 120_000) throw new Error(`${threadId} not idle after 2 min (newest user message ${JSON.stringify(last)})`);
      await sleep(400);
    }
  };

  /** A Bot as bots.ts makes one: folder, project, bot.json, a pinned home chat with auto-settle off, BotState. */
  const makeBot = async (slug: string, name: string, color: string, chatThreadIds: ReadonlyArray<string>) => {
    const workspaceRoot = path.join(listing.value.root, slug);
    await control.createBotFolder(slug);
    const spec = { specVersion: 1, id: slug, version: "1.0.0", name, description: "QA: settled side chats.", avatar: { shape: "squircle", color }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa settled chats" } };
    const botJson = `${JSON.stringify(spec, null, 2)}\n`;
    const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot, title: spec.name }));
    await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
    const homeId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: spec.name, model: FAKE, runtimeMode: "approval-required" }));
    await withT3Script(t3(), (client) => client.pinThread(homeId));
    await withT3Script(t3(), (client) => client.setAutoSettle(homeId, false));
    // Recorded before the chats exist, as bot-web's "+" does (docs/hld/side-chats.md).
    const state = { ...(botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot, homeThreadId: homeId, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown>), chatThreadIds: [...chatThreadIds], generated: { "bot.json": integrityOf(botJson) } };
    const saved = await control.putBotState(slug, state as never, { create: true });
    if (!saved.ok) throw new Error(`BotState ${slug}: ${saved.error}`);
    await withT3Script(t3(), (client) => client.send(homeId, "Good morning"));
    await idle(homeId, "Good morning");
    return { slug, name, projectId: String(projectId), homeId: String(homeId) };
  };

  const sideIds = Array.from({ length: SIDE_CHATS }, () => newId());
  const botA = await makeBot("ledger", "Ledger Keeper", "#7c6cf2", sideIds);
  const botB = await makeBot("scout", "Scout", "#2fa36b", []);

  // 30 side chats of Bot A, made as bot-web makes them (Supervised, the Bot's model, unpinned), each
  // with one fake-agent turn; five at a time.
  for (let start = 0; start < SIDE_CHATS; start += 5) {
    const batch = sideIds.slice(start, start + 5);
    await Promise.all(
      batch.map(async (threadId, offset) => {
        const n = start + offset + 1;
        await withT3Script(t3(), (client) => client.launchThread({ threadId, projectId: botA.projectId, title: titleOf(n), model: FAKE, runtimeMode: "approval-required", text: messageOf(n) }));
        await idle(threadId, messageOf(n));
      }),
    );
  }
  say(`made ${SIDE_CHATS} side chats of ${botA.name}`);
  // Settle every one, back-dated a second apart so #01 is the oldest settled chat on the server.
  const base = Date.now() - (SIDE_CHATS + 5) * 1_000;
  for (const [index, threadId] of sideIds.entries()) await withT3Script(t3(), (client) => client.settleThread(threadId, base + index * 1_000));
  await sleep(1_000);
  const stored = await control.botState(botA.slug);
  const storedIds = stored.ok ? ((stored.value as { chatThreadIds?: ReadonlyArray<string> }).chatThreadIds ?? []) : [];
  check(`BotState records all ${SIDE_CHATS} side chats of ${botA.name}`, storedIds.length === SIDE_CHATS && sideIds.every((id) => storedIds.includes(id)), storedIds.length);
  type Projected = { thread?: { settledOverride?: string | null; settledAt?: string | null; pinnedAt?: string | null; autoSettleDisabledAt?: string | null } };
  const projected = async (threadId: string) => ((await withT3Script(t3("orchestration:read", "orchestration:operate"), (client) => client.threadProjectionJson(threadId))) as Projected).thread;
  const oldest = await projected(sideIds[0]!);
  const newest = await projected(sideIds.at(-1)!);
  check("every side chat is settled (the oldest and the newest read back settled, back-dated)", oldest?.settledOverride === "settled" && newest?.settledOverride === "settled" && Date.parse(String(oldest.settledAt)) < Date.parse(String(newest.settledAt)), { oldest, newest });
  const homeA = await projected(botA.homeId);
  check("the home chats are pinned with auto-settle off, not settled", homeA?.pinnedAt != null && homeA.autoSettleDisabledAt != null && homeA.settledOverride !== "settled", homeA);

  // The server's two views: the script client's (no opt-in: every chat) and bot-web's (opted in).
  const all = await withT3Script(t3(), (client) => client.listThreads);
  observe("script client (no opt-in): Bot A side chats in the shell", all.filter((thread) => sideIds.includes(thread.id)).length);
  const opted = await withT3Script(t3(), (client) => client.olderSettledShell);
  const optedSide = sideIds.filter((id) => opted.threadIds.includes(id));
  observe("opted-in shell (bot-web's): Bot A side chats in the shell", optedSide.length);
  observe("opted-in shell: olderSettled", opted.olderSettled === null ? null : { before: opted.olderSettled.before, counts: opted.olderSettled.counts.map((entry) => ({ project: entry.projectId === botA.projectId ? botA.slug : entry.projectId === botB.projectId ? botB.slug : entry.projectId, count: entry.count })) });
  observe("opted-in shell: the oldest side chat (#01) is in it", opted.threadIds.includes(sideIds[0]!));
  observe("opted-in shell: which side chats dropped out", sideIds.flatMap((id, index) => (opted.threadIds.includes(id) ? [] : [pad(index + 1)])));
  check("the script client's shell holds every side chat (it doesn't opt in)", all.filter((thread) => sideIds.includes(thread.id)).length === SIDE_CHATS);
  check("the opted-in shell holds both home chats", opted.threadIds.includes(botA.homeId) && opted.threadIds.includes(botB.homeId), opted.threadIds.length);
  check(`the opted-in shell keeps the ${KEPT} newest settled side chats and counts the other ${SIDE_CHATS - KEPT} for Bot A's project`, optedSide.length === KEPT && opted.olderSettled?.counts.find((entry) => entry.projectId === botA.projectId)?.count === SIDE_CHATS - KEPT, { kept: optedSide.length, olderSettled: opted.olderSettled });

  const web = `http://127.0.0.1:${values["web-port"]}`;
  const oldestPath = `/bots/${botA.slug}/chats/${chatPathSegment(sideIds[0]!)}`;
  const newestPath = `/bots/${botA.slug}/chats/${chatPathSegment(sideIds.at(-1)!)}`;
  const desktop = await browse("desktop", [
    { viewport: [1440, 900] },
    { eval: "localStorage.setItem('openbots:details-open', 'true'), 'noop'" },
    // (a) Home: both Bots.
    { goto: `${web}/` },
    { waitFor: "[data-testid=roster-row]" },
    ...dark,
    until("document.querySelectorAll('[data-testid=roster-row]').length >= 2", 15_000),
    { sleep: 800 },
    json("home", "return [...document.querySelectorAll('[data-testid=roster-row]')].map((row) => row.getAttribute('data-slug'));"),
    { screenshot: path.join(out, "00-home-1440-dark.png") },
    // (b) Bot A's Chats list (the panel's Library), then every row (Show all).
    { goto: `${web}/bots/${botA.slug}/edit?section=chats` },
    { waitFor: LIBRARY_CHATS },
    ...dark,
    { sleep: 1_500 },
    chatsState,
    { screenshot: path.join(out, "01-chats-1440-dark.png") },
    press("document.querySelector('[data-testid=chats-all]')"),
    { sleep: 800 },
    { eval: "document.querySelector('[data-testid=chats-all]')?.scrollIntoView({ block: 'end' }), 'noop'" },
    { sleep: 400 },
    json("chats-all", "return [...document.querySelectorAll('[data-testid=details-chats] [data-testid=chat-row]')].filter((row) => !row.hasAttribute('data-home') && !row.hasAttribute('data-archived')).map((row) => row.querySelector('[data-testid=chat-open]')?.textContent ?? '');"),
    { screenshot: path.join(out, "02-chats-show-all-1440-dark.png") },
    // Bot B's Chats: the home chat alone.
    { goto: `${web}/bots/${botB.slug}/edit?section=chats` },
    { waitFor: LIBRARY_CHATS },
    { sleep: 1_000 },
    json("chats-b", "return [...document.querySelectorAll('[data-testid=details-chats] [data-testid=chat-row]')].map((row) => ({ home: row.hasAttribute('data-home') }));"),
    // (c) ⌘K: the oldest side chat's title, then its message.
    { goto: `${web}/` },
    { waitFor: "[data-testid=app-shell]" },
    { sleep: 1_200 },
    palette,
    { waitFor: "[data-testid=command-palette] input" },
    { type: ["[data-testid=command-palette] input", titleOf(1)] },
    paletteSettles(titleOf(1)),
    { sleep: 2_500 },
    paletteState("search-title-oldest"),
    { screenshot: path.join(out, "03-search-oldest-title-1440-dark.png") },
    clearPalette,
    { type: ["[data-testid=command-palette] input", messageOf(1)] },
    paletteSettles("receipt batch 01"),
    { sleep: 2_500 },
    paletteState("search-message-oldest"),
    { screenshot: path.join(out, "04-search-oldest-message-1440-dark.png") },
    clearPalette,
    { type: ["[data-testid=command-palette] input", titleOf(SIDE_CHATS)] },
    paletteSettles(titleOf(SIDE_CHATS)),
    { sleep: 2_500 },
    paletteState("search-title-newest"),
    { press: "Escape" },
    // (d) The oldest side chat by its URL (and the newest, for comparison).
    { goto: `${web}${oldestPath}` },
    sideChatOpens,
    ...dark,
    { sleep: 2_500 },
    json("url-oldest", `return { path: location.pathname, title: document.querySelector('[data-testid=side-chat-title]')?.textContent ?? null, missing: document.querySelector('[data-testid=chat-missing]')?.textContent ?? null, messages: [...document.querySelectorAll('[data-testid=user-message]')].map((node) => node.textContent), inList: !!document.querySelector('[data-testid=details-chats] [data-testid=chat-row][data-thread="${sideIds[0]}"]') };`),
    { screenshot: path.join(out, "05-oldest-by-url-1440-dark.png") },
    { goto: `${web}${newestPath}` },
    sideChatOpens,
    { sleep: 2_000 },
    json("url-newest", "return { title: document.querySelector('[data-testid=side-chat-title]')?.textContent ?? null, missing: document.querySelector('[data-testid=chat-missing]')?.textContent ?? null, messages: [...document.querySelectorAll('[data-testid=user-message]')].map((node) => node.textContent) };"),
    // Last (a page after it may not load): the ⌘K message result for the oldest side chat, opened.
    { goto: `${web}/` },
    { waitFor: "[data-testid=app-shell]" },
    { sleep: 1_200 },
    palette,
    { waitFor: "[data-testid=command-palette] input" },
    { type: ["[data-testid=command-palette] input", messageOf(1)] },
    paletteSettles("receipt batch 01"),
    { sleep: 2_500 },
    { eval: "(() => { const item = [...document.querySelectorAll('[data-testid=command-palette] [data-slot=command-item]')].find((node) => node.textContent.includes('receipt batch 01')); item?.click(); return 'noop'; })()" },
    sideChatOpens,
    { sleep: 2_000 },
    json("search-open-oldest", "return { path: location.pathname, title: document.querySelector('[data-testid=side-chat-title]')?.textContent ?? null, missing: document.querySelector('[data-testid=chat-missing]')?.textContent ?? null };"),
    { screenshot: path.join(out, "07-search-result-oldest-opened-1440-dark.png") },
  ]);

  const home = (desktop.get("home") as Array<string> | undefined) ?? [];
  check("(a) both Bots are on Home", home.includes(botA.slug) && home.includes(botB.slug), home);
  const chats = desktop.get("chats") as { rows: Array<{ thread: string; home: boolean; archived: boolean; text: string }>; showAll: string | null; archivedToggle: string | null } | undefined;
  check(`(b) ${botA.name}'s Chats list has its home chat first`, chats?.rows[0]?.home === true && chats.rows[0].thread === botA.homeId, chats?.rows[0]);
  const listed = (desktop.get("chats-all") as Array<string> | undefined) ?? [];
  const showAllCount = Number(/Show all (\d+)/.exec(chats?.showAll ?? "")?.[1] ?? NaN);
  observe("(b) Chats list: side chats shown (after Show all)", listed.length);
  observe("(b) Chats list: the Show all button", chats?.showAll ?? null);
  observe("(b) Chats list: the archived fold", chats?.archivedToggle ?? null);
  observe("(b) Chats list: the oldest listed", listed.at(-1) ?? null);
  observe("(b) Chats list: missing titles", Array.from({ length: SIDE_CHATS }, (_, index) => titleOf(index + 1)).filter((title) => !listed.some((text) => text.includes(title))));
  // Research 29 R6, decided from this run: the shell leaves the oldest out, so the list reads the
  // Bot's older settled chats in pages (t3.shell.olderChatsAtom) and shows every one.
  const missingTitles = Array.from({ length: SIDE_CHATS }, (_, index) => titleOf(index + 1)).filter((title) => !listed.some((text) => text.includes(title)));
  check(`(b) the Chats list shows all ${SIDE_CHATS} settled side chats, the ${SIDE_CHATS - optedSide.length} the shell left out too`, listed.length === SIDE_CHATS && missingTitles.length === 0 && (Number.isNaN(showAllCount) || showAllCount === SIDE_CHATS), { listed: listed.length, showAll: chats?.showAll, shell: optedSide.length, missingTitles });
  const chatsB = (desktop.get("chats-b") as Array<{ home: boolean }> | undefined) ?? [];
  check(`(b) ${botB.name}'s Chats list is its home chat alone`, chatsB.length === 1 && chatsB[0]!.home, chatsB);
  type Palette = { groups: Array<{ label: string; items: Array<string> }>; empty: string | null; status: string | null };
  const found = (label: string, text: string) => {
    const state = desktop.get(label) as Palette | undefined;
    return { found: (state?.groups ?? []).some((group) => group.items.some((item) => item.includes(text) || item.includes(botA.name))), state };
  };
  const titleOldest = found("search-title-oldest", titleOf(1));
  const messageOldest = found("search-message-oldest", "receipt batch 01");
  const titleNewest = found("search-title-newest", titleOf(SIDE_CHATS));
  observe("(c) ⌘K finds the oldest side chat by its title", titleOldest.found);
  observe("(c) ⌘K for the oldest title shows", titleOldest.state);
  observe("(c) ⌘K finds the oldest side chat by its message", messageOldest.found);
  observe("(c) ⌘K for the oldest message shows", messageOldest.state);
  observe("(c) ⌘K finds the newest side chat by its title", titleNewest.found);
  observe("(c) opening the ⌘K message result for the oldest side chat", desktop.get("search-open-oldest"));
  const urlOldest = desktop.get("url-oldest") as { path: string; title: string | null; missing: string | null; messages: Array<string>; inList: boolean } | undefined;
  const urlNewest = desktop.get("url-newest") as { title: string | null; missing: string | null; messages: Array<string> } | undefined;
  observe("(d) the oldest side chat by URL", urlOldest);
  observe("(d) the newest side chat by URL", urlNewest);
  check("(d) the newest side chat opens by its URL with its message", urlNewest?.title === titleOf(SIDE_CHATS) && urlNewest.messages.some((text) => text.includes(messageOf(SIDE_CHATS))), urlNewest);
  check("(d) the oldest side chat (left out of the shell) opens by its URL with its message", urlOldest?.title === titleOf(1) && urlOldest.missing === null && urlOldest.messages.some((text) => text.includes(messageOf(1))), urlOldest);
  check("(c) ⌘K finds the oldest side chat by its message", messageOldest.found, messageOldest.state);
  const openedOldest = desktop.get("search-open-oldest") as { path: string; title: string | null; missing: string | null } | undefined;
  check("(c) its result opens it on the Bot's side-chat page, not \"wasn't found\"", openedOldest?.title === titleOf(1) && openedOldest.missing === null && openedOldest.path.startsWith(`/bots/${botA.slug}/chats/`), openedOldest);

  // 390: the Chats list in the panel's Library (a sheet).
  const phone = await browse("phone", [
    { viewport: [390, 844] },
    { goto: `${web}/bots/${botA.slug}/edit?section=chats` },
    { waitFor: LIBRARY_CHATS },
    ...dark,
    { sleep: 1_000 },
    { sleep: 700 },
    { eval: "document.querySelector('[data-testid=details-chats]')?.scrollIntoView({ block: 'start' }), 'noop'" },
    { sleep: 500 },
    chatsState,
    { screenshot: path.join(out, "06-chats-390-dark.png") },
  ]);
  const phoneChats = phone.get("chats") as { rows: Array<{ home: boolean }>; showAll: string | null } | undefined;
  check("at 390 the panel's Library › Chats lists the home chat first", phoneChats?.rows[0]?.home === true, phoneChats?.rows[0]);
  observe("at 390 the Show all button", phoneChats?.showAll ?? null);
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
