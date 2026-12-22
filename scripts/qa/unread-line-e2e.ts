#!/usr/bin/env node
// The "New" line (bot-kit chat/feedUnread.ts, bot-web chat/UnreadLine.tsx) on the PRODUCTION build
// served by a PRIVATE stack (its own state dir and ports, the fake agent), in headless Chrome.
//
//   node scripts/ws.mjs build @open-bots/bot-web
//   node scripts/qa/unread-line-e2e.ts [--t3-port 5591 --control-port 5592 --web-port 5593]
//     [--state DIR] [--out DIR] [--only chat,room]
//
// Checks, each a pass/fail line:
//   chat   a Bot's chat looked at, then left: no line while nothing is new. Three turns come while
//          you are away (your own messages from another device, long replies): on return the line
//          sits right above the first new reply (never above your message), the chat opens with the
//          line at the top of the view (not at the bottom) and "Jump to latest" offers the rest; the
//          line stays when you scroll to the bottom; the next open has no line and lands at the
//          bottom. A shot of the open at the line for light and dark at 1440, and at 390, in --out.
//   room   a group chat looked at, then left; a message and its reply come while you are away: on
//          return the line is right above the reply (not above your message), in view at the
//          bottom; the next open has none. A shot in --out.
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient, type RoomLine } from "../../packages/bot-kit/src/control/index.ts";
import { integrityOf } from "../../packages/bot-kit/src/domain/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
// @ts-expect-error plain JS helper
import { startAndEnd } from "../lib/startAndEnd.mjs";
import { launchChrome } from "./cdp.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5593" },
    "t3-port": { type: "string", default: "5591" },
    "control-port": { type: "string", default: "5592" },
    // A state folder of its own (removed at the end) unless one is given (kept).
    state: { type: "string" },
    out: { type: "string", default: path.join(os.tmpdir(), "unread-line-e2e") },
    only: { type: "string", default: "chat,room" },
  },
});
const ports = { web: values["web-port"]!, t3: values["t3-port"]!, control: values["control-port"]! };
for (const port of Object.values(ports)) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");
const state = values.state ? path.resolve(values.state) : fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "unread-line-e2e-state-")));
if (/[\\/]\.t3([\\/]|$)/.test(state)) throw new Error("never under ~/.t3");
fs.mkdirSync(state, { recursive: true, mode: 0o700 });
const out = path.resolve(values.out!);
fs.mkdirSync(out, { recursive: true });
const only = new Set(values.only!.split(","));

const env = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: state, OPEN_BOTS_SERVER_PORT: ports.t3, OPEN_BOTS_CONTROL_PORT: ports.control, OPEN_BOTS_WEB_PORT: ports.web };
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
};
const FAKE = { instanceId: "fake", model: "default" };
const SLUG = "unread-qa";
const PEER = "unread-peer";
const t3Url = `http://127.0.0.1:${ports.t3}`;
const web = `http://127.0.0.1:${ports.web}`;

let cachedToken: { readonly token: string; readonly at: number } | null = null;
const t3 = () => {
  if (cachedToken === null || Date.now() - cachedToken.at > 10 * 60_000) cachedToken = { token: (JSON.parse(openbots("token", "--json")) as { token: string }).token, at: Date.now() };
  return { url: t3Url, token: cachedToken.token };
};
const scriptMessage = (text: string) => `/script ${JSON.stringify({ chunkMs: 0, steps: [{ say: text }] })}`;
const marker = (kind: string) => `ul-${kind}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
/** A reply taller than a screen: the new rows run past the fold. */
function longText(mark: string): string {
  const parts: Array<string> = [`Here is the update. ${mark}`, ""];
  for (let block = 0; block < 6; block += 1) parts.push(`Part ${block + 1}: what changed in the plan this week, with enough words to wrap twice on a phone and once on a wide screen, and the one thing left for tomorrow.`, "");
  return parts.join("\n");
}

/** One turn through the script client (a message you send from another device): send, then wait for the reply with `mark`. */
async function turn(threadId: string, text: string, mark: string, timeoutMs = 90_000) {
  await withT3Script(t3(), (client) => client.send(threadId, text));
  const started = Date.now();
  for (;;) {
    const view = await withT3Script(t3(), (client) => client.thread(threadId));
    if (!view.running && view.messages.at(-1)?.role === "assistant" && view.messages.at(-1)!.text.includes(mark)) return;
    if (Date.now() - started > timeoutMs) throw new Error(`a turn did not finish in ${timeoutMs} ms (run ${view.runStatus})`);
    await sleep(60);
  }
}

async function makeBot(control: ReturnType<typeof makeControlClient>, root: string, environmentId: string, slug: string, name: string) {
  const workspaceRoot = path.join(root, slug);
  const folder = await control.createBotFolder(slug);
  if (!folder.ok) throw new Error(`${slug}: ${folder.error}`);
  const spec = { specVersion: 1, id: slug, version: "1.0.0", name, description: "QA: the New line.", avatar: { shape: "squircle", color: "#3b82c4" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa unread line" } };
  const botJson = `${JSON.stringify(spec, null, 2)}\n`;
  const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot, title: name }));
  await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
  await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "AGENTS.md", `# ${slug}\n\nQA: the New line.\n`));
  await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "SOUL.md", "Be brief.\n"));
  const threadId = String(await withT3Script(t3(), (client) => client.launchThread({ projectId, title: name, model: FAKE, runtimeMode: "approval-required" })));
  await withT3Script(t3(), (client) => client.pinThread(threadId));
  await withT3Script(t3(), (client) => client.setAutoSettle(threadId, false));
  const botState = { ...(botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot, homeThreadId: threadId, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown>), generated: { "bot.json": integrityOf(botJson) } };
  const saved = await control.putBotState(slug, botState as never, { create: true });
  if (!saved.ok) throw new Error(`BotState ${slug}: ${saved.error}`);
  return { projectId, threadId };
}

/** A ULID-shaped room message id (the room host's own shape). */
const roomId = (stamp: number, n: number) => {
  const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  let time = "";
  let ms = stamp;
  for (let index = 0; index < 10; index += 1) {
    time = CROCKFORD[ms % 32] + time;
    ms = Math.floor(ms / 32);
  }
  return `rm_${time}${n.toString(32).toUpperCase().replace(/[ILOU]/g, "0").padStart(16, "0")}`;
};

type Page = Awaited<ReturnType<Awaited<ReturnType<typeof launchChrome>>["newPage"]>>;
const ev = <T = any>(page: Page, expression: string): Promise<T> => page.evaluate(expression) as Promise<T>;
const chromes: Array<{ close: () => void }> = [];
const exceptions: Array<string> = [];
async function newPage(options: { width: number; height: number; dark?: boolean; touch?: boolean }): Promise<Page> {
  const chrome = await launchChrome({ timeoutMs: 60_000 });
  chromes.push(chrome);
  const page: Page = await chrome.newPage({ width: options.width, height: options.height });
  page.on((message: { method?: string; params?: any }) => {
    if (message.method === "Runtime.exceptionThrown") exceptions.push(`${options.width}: ${startAndEnd(String(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text))}`);
  });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: options.dark ? "dark" : "light" }] });
  if (options.touch) await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  const pairUrl = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", ports.web))?.[0] ?? null;
  if (!pairUrl) throw new Error("no pairing link");
  await page.goto(pairUrl);
  await page.waitFor("[data-testid=app-shell], [data-testid=composer-input]", { timeout: 30_000 }).catch(() => undefined);
  await sleep(1500);
  return page;
}

/** The feed on screen, its visible part (under a phone's floating header, above the composer), the line, and the rows around it. */
const READ = String.raw`(() => {
  const feed = document.querySelector('[data-testid="main-pane"] [data-testid="chat-feed"]') || document.querySelector('[data-testid="chat-feed"]') || document.querySelector('[data-testid="room-feed"]');
  if (!feed) return null;
  const box = feed.getBoundingClientRect();
  const style = getComputedStyle(feed);
  // Where the first row sits at the top of the scroller (under a phone's floating header too).
  const viewTop = box.top + (parseFloat(style.paddingTop) || 0);
  const viewBottom = box.bottom - (parseFloat(style.paddingBottom) || 0);
  const rows = [...feed.querySelectorAll("[data-row-key]")];
  const at = rows.findIndex((row) => row.dataset.rowKey === "unread");
  const line = at === -1 ? null : rows[at];
  const lineBox = line ? line.getBoundingClientRect() : null;
  const after = at === -1 ? [] : rows.slice(at + 1, at + 4).map((row) => ({ key: row.dataset.rowKey, row: row.dataset.row || null, text: (row.textContent || "").slice(0, 120) }));
  const before = at <= 0 ? null : { key: rows[at - 1].dataset.rowKey, row: rows[at - 1].dataset.row || null, text: (rows[at - 1].textContent || "").slice(0, 120) };
  const jump = document.querySelector("[data-testid=jump-to-latest]");
  return {
    rows: rows.length,
    line: line ? { text: line.textContent, top: lineBox.top - viewTop, bottom: lineBox.bottom - viewTop, viewHeight: viewBottom - viewTop, focusable: !!line.querySelector("[tabindex], button, a, [data-message-row]") } : null,
    before, after,
    gap: feed.scrollHeight - feed.scrollTop - feed.clientHeight,
    jump: jump ? jump.textContent : null,
  };
})()`;
type Read = { rows: number; line: { text: string; top: number; bottom: number; viewHeight: number; focusable: boolean } | null; before: { key: string; row: string | null; text: string } | null; after: Array<{ key: string; row: string | null; text: string }>; gap: number; jump: string | null };

/**
 * Waits until the server has the chat read up to its newest message, as a person who has looked at
 * it leaves it. A new browser's first page (the pairing link, then the home page, which shows this
 * chat) marks it in a task after it loads; a chat never looked at shows the line over every reply
 * since T3's first read mark (designed). A fixed sleep raced that on a busy machine, and the first
 * shape's "looked at, nothing new" open found the line.
 */
async function readOnServer(threadId: string, label: string) {
  const started = Date.now();
  let seen: { mark: string | null; newest: string | null } = { mark: null, newest: null };
  for (;;) {
    // The projection's times are date objects; their JSON is the ISO string.
    const projection = JSON.parse(JSON.stringify(await withT3Script(t3(), (client) => client.projection(threadId)))) as { thread?: { lastVisitedAt?: string | null }; messages?: ReadonlyArray<{ createdAt?: string }> };
    seen = { mark: projection.thread?.lastVisitedAt ?? null, newest: (projection.messages ?? []).map((message) => message.createdAt ?? "").sort().at(-1) ?? null };
    if ((seen.mark !== null && seen.newest !== null && Date.parse(seen.mark) >= Date.parse(seen.newest)) || Date.now() - started > 30_000) break;
    await sleep(250);
  }
  check(`${label}: the chat is read on the server before it opens`, seen.mark !== null && seen.newest !== null && Date.parse(seen.mark) >= Date.parse(seen.newest), { ...seen, waitedMs: Date.now() - started });
}
/** Opens a page of the app and waits until its feed has rows and has settled (the chat marks itself seen meanwhile). */
async function open(page: Page, url: string) {
  await page.goto(url);
  for (let tries = 0; tries < 60; tries += 1) {
    const read = await ev<Read | null>(page, READ).catch(() => null);
    if (read !== null && read.rows > 0) break;
    if (tries > 10) await ev(page, `window.dispatchEvent(new Event("focus")), 0`).catch(() => 0);
    await sleep(500);
  }
  await sleep(2500);
  return ev<Read>(page, READ);
}
/** Another Bot's chat (on a computer the home page shows a Bot's chat: this one would stay on screen). */
async function leave(page: Page) {
  await page.goto(`${web}/bots/${PEER}`);
  await sleep(1500);
}
const toBottom = (page: Page) => ev(page, `(async () => { const feed = document.querySelector('[data-testid="chat-feed"]') || document.querySelector('[data-testid="room-feed"]'); feed.scrollTop = feed.scrollHeight; await new Promise((r) => setTimeout(r, 800)); feed.scrollTop = feed.scrollHeight; await new Promise((r) => setTimeout(r, 800)); return 0; })()`);

let exitCode = 0;
async function phase(name: string, run: () => Promise<void>) {
  if (!only.has(name)) return;
  say(`-- ${name}`);
  try {
    await run();
  } catch (error) {
    check(`${name}: ran to the end`, false, { error: error instanceof Error ? error.message.slice(0, 400) : String(error) });
  }
}

try {
  say(`load average ${os.loadavg().map((value) => Math.round(value * 10) / 10).join(" / ")} (${os.cpus().length} cores); state ${state}`);
  openbots("start", "--port", ports.t3, "--control-port", ports.control, "--web-port", ports.web);
  const control = makeControlClient({ url: `http://127.0.0.1:${ports.control}`, token: fs.readFileSync(path.join(state, "control", "token"), "utf8").trim() });
  await withT3Script({ url: t3Url, token: (JSON.parse(openbots("token", "--json", "--scope", "providers:manage", "--scope", "orchestration:operate", "--scope", "orchestration:read")) as { token: string }).token }, (client) =>
    client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }),
  );
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);
  const known = new Map<string, string>();
  const seedFile = path.join(state, "unread-seed.json");
  if (fs.existsSync(seedFile)) for (const [slug, threadId] of Object.entries(JSON.parse(fs.readFileSync(seedFile, "utf8")) as Record<string, string>)) known.set(slug, threadId);
  for (const [slug, name] of [[SLUG, "Unread QA"], [PEER, "Unread Peer"]] as const) {
    if (known.has(slug)) continue;
    if (listing.value.bots.some((bot: { readonly botId: string }) => bot.botId === slug)) throw new Error(`${slug} exists in ${state} without a seed file: use another --state`);
    known.set(slug, (await makeBot(control, listing.value.root, environmentId, slug, name)).threadId);
    fs.writeFileSync(seedFile, `${JSON.stringify(Object.fromEntries(known), null, 2)}\n`, { mode: 0o600 });
  }
  const threadId = known.get(SLUG)!;
  // Some history to scroll: short turns, once.
  const view = await withT3Script(t3(), (client) => client.thread(threadId));
  if (view.messages.length < 16) {
    for (let index = 0; index < 8; index += 1) {
      const mark = marker("h");
      await turn(threadId, scriptMessage(`Noted, item ${index + 1}. ${mark}`), mark);
    }
  }

  await phase("chat", async () => {
    for (const shot of [
      { label: "1440 light", width: 1440, height: 900 },
      { label: "1440 dark", width: 1440, height: 900, dark: true },
      { label: "390 light", width: 390, height: 844, touch: true },
    ]) {
      const page = await newPage(shot);
      await readOnServer(threadId, `${shot.label} setup`);
      const first = await open(page, `${web}/bots/${SLUG}`);
      check(`${shot.label}: looked at, nothing new: no line`, first.line === null, { rows: first.rows });
      await leave(page);
      // Away: you send from another device; the Bot answers at length.
      const marks = [marker("a"), marker("b"), marker("c")];
      for (const mark of marks) await turn(threadId, scriptMessage(longText(mark)), mark);
      const back = await open(page, `${web}/bots/${SLUG}`);
      check(`${shot.label}: on return the line sits right above the first new reply, not above your message`, back.line !== null && back.line.text === "New" && back.after[0]?.row === "assistant" && back.after[0].text.includes(marks[0]!) && back.before?.row === "user", { before: back.before, after: back.after[0] ?? null });
      check(`${shot.label}: the line is quiet: nothing in it takes the focus`, back.line !== null && !back.line.focusable);
      check(`${shot.label}: it opens at the line (near the top of the view), not at the bottom; the pill offers the rest`, back.line !== null && back.line.top >= -4 && back.line.top <= 24 && back.gap > 200 && back.jump !== null, { top: back.line?.top ?? null, gap: Math.round(back.gap), jump: back.jump });
      const file = path.join(out, `unread-${shot.label.replace(" ", "-")}.png`);
      await page.screenshot(file);
      say(`  shot ${file}`);
      await toBottom(page);
      const bottom = await ev<Read>(page, READ);
      check(`${shot.label}: the line stays while you are in the chat (at the bottom)`, bottom.rows > 0 && bottom.gap <= 4 && (await ev<boolean>(page, `!!document.querySelector('[data-row-key="unread"]')`)), { gap: Math.round(bottom.gap) });
      await leave(page);
      const again = await open(page, `${web}/bots/${SLUG}`);
      check(`${shot.label}: the next open has no line and lands at the bottom`, again.line === null && again.gap <= 4, { gap: Math.round(again.gap) });
      await page.close();
    }
  });

  await phase("room", async () => {
    await control.ensureBotsProvider();
    const roomFile = path.join(state, "unread-room.json");
    let slug = fs.existsSync(roomFile) ? (JSON.parse(fs.readFileSync(roomFile, "utf8")) as { slug: string }).slug : null;
    if (slug === null) {
      const made = await control.rooms.create({ name: "Unread Room", purpose: "QA: the New line.", bots: [SLUG, PEER], lead: SLUG, budget: 5_000_000 });
      if (!made.ok) throw new Error(`room: ${made.error}`);
      slug = made.value.slug;
      fs.writeFileSync(roomFile, `${JSON.stringify({ slug })}\n`, { mode: 0o600 });
    }
    const roomSlug = slug;
    /** You post into the room, and the lead's reply lands (the fake agent reports no usage, so the room then pauses: Resume). */
    const exchange = async (text: string) => {
      const before = await control.rooms.log(roomSlug);
      const replies = before.ok ? before.value.filter((line: RoomLine) => line.kind === "reply").length : 0;
      const room = await control.rooms.get(roomSlug);
      if (room.ok && room.value.state === "paused") await control.rooms.resume(roomSlug);
      const posted = await control.rooms.post(roomSlug, { id: roomId(Date.now(), Math.floor(Math.random() * 1_000_000)), text });
      if (!posted.ok) throw new Error(`room post: ${posted.error}`);
      for (let tries = 0; tries < 200; tries += 1) {
        await sleep(400);
        const log = await control.rooms.log(roomSlug);
        if (log.ok && log.value.filter((line: RoomLine) => line.kind === "reply").length > replies) {
          const after = await control.rooms.get(roomSlug);
          if (after.ok && after.value.state === "paused") await control.rooms.resume(roomSlug);
          await sleep(500);
          return;
        }
      }
      throw new Error("the room's lead never replied");
    };
    const first = await control.rooms.log(roomSlug);
    if (!first.ok || !first.value.some((line: RoomLine) => line.kind === "reply")) await exchange("Hello, both of you.");
    const page = await newPage({ width: 1440, height: 900 });
    const looked = await open(page, `${web}/rooms/${roomSlug}`);
    check("room: looked at, nothing new: no line", looked.line === null, { rows: looked.rows });
    await leave(page);
    await exchange("Where are we on the plan?");
    const back = await open(page, `${web}/rooms/${roomSlug}`);
    check("room: on return the line sits right above the reply, not above your message", back.line !== null && back.line.text === "New" && back.after[0] !== undefined && back.after[0].text.length > 0 && !!back.before && back.before.text.includes("Where are we on the plan?"), { before: back.before, after: back.after[0] ?? null });
    check("room: a short new stretch stays at the bottom, the line in view", back.line !== null && back.gap <= 4 && back.line.top >= -4 && back.line.bottom <= back.line.viewHeight, { gap: Math.round(back.gap), top: back.line?.top ?? null });
    const file = path.join(out, "unread-room-1440-light.png");
    await page.screenshot(file);
    say(`  shot ${file}`);
    await leave(page);
    const again = await open(page, `${web}/rooms/${roomSlug}`);
    check("room: the next open has no line", again.line === null);
    await page.close();
  });

  check("no exceptions on the pages", exceptions.length === 0, exceptions.length ? exceptions.slice(0, 5) : undefined);
} catch (error) {
  exitCode = 1;
  say(`FAIL ${error instanceof Error ? error.stack : String(error)}`);
} finally {
  for (const chrome of chromes) {
    try {
      chrome.close();
    } catch {
      // closed
    }
  }
  try {
    openbots("stop");
  } catch {
    // already stopped
  }
  if (!values.state) removeState(state);
}
const failed = checks.filter((entry) => !entry.ok).length;
say(JSON.stringify({ checks: checks.length, failed }));
process.exit(failed > 0 || exitCode !== 0 ? 1 : 0);
