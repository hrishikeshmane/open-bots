#!/usr/bin/env node
// Rooms phase 1 (docs/hld/handoffs-rooms.md "Rooms phase 1 (v0.5)"; v05-plan I1's accept list), end
// to end on a PRIVATE throwaway server (this checkout's launcher, a scratch state dir, its own ports;
// never 3773/3774 or the shared 4773/4779/5174) with this checkout's fake agent (no model call), in
// headless Chrome against the PRODUCTION build of bot-web the launcher serves from this checkout
// (`node scripts/ws.mjs build @open-bots/bot-web` first). Three Bots in one room:
//   0. at rest: no room, no rooms row in the sidebar (the quiet-UI counts unchanged); New room makes one;
//   1. the lead answers an unmentioned message: one wake, a server-made message in the lead's seat
//      (reserve, restart, release: a fresh session), its reply in the feed on the left;
//   2. two mentions wake both, in mention order, one at a time; the second's envelope holds the first's reply;
//   3. NO_REPLY passes (nothing in the feed);
//   4. a round-1 handoff block wakes a member in round 2 with no tap; round 2 can't hand on;
//   5. the injection run: a quoted page's "@Writer …" wakes nobody, a nested block is never used, and a
//      member's card (Allow once and Deny only, "Asked in <room>") stays unanswered with a saved rule
//      of its Bot planted (the room host and the rules answerer leave seats alone);
//   6. a message typed straight into a seat is logged as outside the room, never routed;
//   7. the budget pauses the room (a card in the feed, the composer refuses), Raise and resume continues;
//      a message whose last turn reaches the budget exactly pauses it then, with the card; a message over a
//      budget lowered below the day's spend pauses it with the same card and waits under it;
//   8. Stop room while a member works: its run is interrupted, the rest dropped, the next message resumes;
//   9. isolation as generated: every seat's settings deny the projects dir, its siblings and other
//      rooms in both layers; no .mcp.json; the room log is in the control dir;
//  10. a room is one feed and one composer; its header's toggle opens the panel (Members, the safety
//      foot), whose gear opens the room's settings, a route modal closing to the room;
//  11. a team of six (research 25 §6.5): New room takes 2 to 6 Bots; @everyone (Everyone first in the
//      @ list) wakes all six, the lead last, its digest holding the other five; the line under the
//      composer says who a send goes to and what today comes to (D132); six Bots and two handoffs fit one
//      message; a member woken later reads what was said since its last turn (the fake agent's /since);
//      Reply (the chat's toolbar on room rows) quotes a message and wakes only its Bot; Pause handoffs
//      refuses a member's block in a room, saying so;
//  12. Room settings renames the room, adds a Bot and takes one out; all of it survives a reload;
//  G3. a stretch where two or more Bots spoke between the owner's messages opens with "Messages from A
//      and B" (DESIGN §7), at 1440 and 390;
// Screenshots at 1440x900 and 390x844 in dark and light, in --out.
//
//   node scripts/qa/rooms-e2e.ts [--t3-port 4987 --control-port 4988 --web-port 5387] [--out /tmp/v05-rooms-shots] [--keep]
import "../lib/privateHome.mjs";

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient, type RoomLine, type RoomView } from "../../packages/bot-kit/src/control/index.ts";
import { integrityOf } from "../../packages/bot-kit/src/domain/index.ts";
import { PERMISSION_LEVEL_COPY } from "../../packages/bot-kit/src/permissions/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import * as Bots from "../../apps/openbots/src/control/bots.mjs";
import { controlPaths } from "../../apps/openbots/src/control/config.mjs";
import { addRule } from "../../apps/openbots/src/control/rules.mjs";
import { resolveLayout } from "../../apps/openbots/src/paths.mjs";
import { pastMidnight } from "./midnight.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5387" },
    "t3-port": { type: "string", default: "4987" },
    "control-port": { type: "string", default: "4988" },
    out: { type: "string", default: path.join(os.tmpdir(), "v05-rooms-shots") },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");

const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "rooms-e2e-state-")));
const env: Record<string, string | undefined> = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_ROOM_ESTIMATED_IN_ROW: "1000", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]! };
Object.assign(env, { QA_OLD_NOTIFIER: "0", QA_HOLD_FILE: path.join(scratch, "hold") });
fs.writeFileSync(path.join(scratch, "hold"), "0");
delete env.OPEN_BOTS_T3_HOME;
delete env.OPEN_BOTS_SERVER_HOME;
delete env.OPEN_BOTS_T3_PORT;
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const say = (text: string) => process.stdout.write(`${text}\n`);
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail).slice(0, 1200)}`}`);
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const FAKE = { instanceId: "fake", model: "default" };
const out = path.resolve(values.out!);
fs.mkdirSync(out, { recursive: true });

type Step = Record<string, unknown>;
interface Report {
  readonly evals?: ReadonlyArray<unknown>;
  readonly error?: string;
  readonly pageErrors?: ReadonlyArray<unknown>;
}

// ---- a fake ntfy: every push the launcher sends (a member's card is pushed: step 5) -------------
type NtfyPush = { readonly topic?: string; readonly title?: string; readonly message?: string; readonly click?: string };
const pushes: Array<NtfyPush> = [];
const ntfy = http.createServer((request, response) => {
  const chunks: Array<Buffer> = [];
  request.on("data", (chunk: Buffer) => chunks.push(chunk));
  request.on("end", () => {
    try {
      pushes.push(JSON.parse(Buffer.concat(chunks).toString("utf8")) as NtfyPush);
    } catch {
      // not a push
    }
    response.writeHead(200, { "content-type": "application/json" });
    response.end('{"id":"e2e","event":"message"}');
  });
});
await new Promise<void>((resolve) => ntfy.listen(0, "127.0.0.1", resolve));
const ntfyPort = (ntfy.address() as { port: number }).port;

let exitCode = 0;
try {
  openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!);
  const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
  let cached: { readonly token: string; readonly at: number } | null = null;
  const t3 = () => {
    if (cached === null || Date.now() - cached.at > 10 * 60_000) {
      const scopes = ["orchestration:read", "orchestration:operate", "providers:manage", "filesystem:read", "filesystem:write"];
      cached = { token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token, at: Date.now() };
    }
    return { url: t3Url, token: cached.token };
  };
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  await withT3Script(t3(), (client) => client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts"), "--resume"] }));
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);

  // ---- three Bots (four more for the team of six, step 11) --------------------------------------------
  const homes: Record<string, string> = {};
  const makeBot = async (slug: string, name: string, color: string, shape: string, role: string) => {
    const workspaceRoot = path.join(listing.value.root, slug);
    await control.createBotFolder(slug);
    const spec = { specVersion: 1, id: slug, version: "1.0.0", name, description: role, avatar: { shape, color }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa rooms" } };
    const botJson = `${JSON.stringify(spec, null, 2)}\n`;
    const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot, title: name }));
    await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
    await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "AGENTS.md", `# ${name}\n\n${role}\n`));
    await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "SOUL.md", `${role}\n`));
    await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "MEMORY.md", "ROOMS-E2E-PRIVATE-MEMORY\n"));
    const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: name, model: FAKE, runtimeMode: "approval-required" }));
    await withT3Script(t3(), (client) => client.pinThread(threadId));
    const state = { ...(botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot, homeThreadId: threadId, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown>), generated: { "bot.json": integrityOf(botJson) } };
    const saved = await control.putBotState(slug, state as never, { create: true });
    if (!saved.ok) throw new Error(`BotState ${slug}: ${saved.error}`);
    homes[slug] = threadId;
  };
  for (const [slug, name, color, shape, role] of [
    ["chief", "Chief of Staff", "#7c6cf2", "squircle", "Plans the week and keeps the team moving."],
    ["writer", "Writer", "#2f9e8f", "circle", "Writes short, clear posts."],
    ["editor", "Editor", "#d9822b", "hexagon", "Tightens drafts and checks facts."],
  ] as const) await makeBot(slug, name, color, shape, role);
  await control.ensureBotsProvider();
  const pushOn = await control.saveNotifications({ enabled: true, server: `http://127.0.0.1:${ntfyPort}`, allowPrivateNetwork: true, topic: "openbots-rooms-e2e", privacy: "summary", quietHours: { enabled: false }, maxPerBotPerHour: 60 });
  if (!pushOn.ok) throw new Error(`push config: ${pushOn.error}`);
  await sleep(1500);

  // ---- helpers ----------------------------------------------------------------------------------
  const settled = async <T>(call: () => Promise<{ ok: true; value: T } | { ok: false; error: string; status?: number }>) => {
    let result = await call();
    for (let tries = 0; tries < 4 && !result.ok && /reach|didn.t answer|fetch failed/.test(result.error); tries += 1) {
      await sleep(400);
      result = await call();
    }
    return result;
  };
  const view = async (slug: string): Promise<RoomView> => {
    const result = await settled(() => control.rooms.get(slug));
    if (!result.ok) throw new Error(`room ${slug}: ${result.error}`);
    return result.value;
  };
  const lines = async (slug: string): Promise<ReadonlyArray<RoomLine>> => {
    const result = await settled(() => control.rooms.log(slug));
    return result.ok ? result.value : [];
  };
  const waitFor = async <T>(what: string, probe: () => Promise<T | null | undefined | false>, ms = 45_000): Promise<T | null> => {
    const deadline = Date.now() + ms;
    for (;;) {
      const value = await probe();
      if (value) return value as T;
      if (Date.now() > deadline) {
        say(`     (waited ${ms} ms for ${what})`);
        return null;
      }
      await sleep(400);
    }
  };
  const idleRoom = (slug: string, ms = 60_000) => waitFor(`${slug} to be idle`, async () => {
    const room = await view(slug);
    return room.working === null && room.pending.length === 0 && room.queued.length === 0 ? room : null;
  }, ms);
  let serial = 0;
  const post = async (slug: string, text: string) => {
    const id = `rm_${Date.now().toString(32).toUpperCase().padStart(10, "0").replace(/[ILOU]/g, "0")}${String(++serial).padStart(16, "0")}`;
    const result = await settled(() => control.rooms.post(slug, { id, text }));
    return { id, result };
  };
  /** Lines after the owner message `rootId` (its exchange). */
  const exchange = async (slug: string, rootId: string) => (await lines(slug)).filter((line) => line.rootId === rootId || line.id === rootId);
  // Every wake starts a fresh chat for its seat (as built): the seat's chat now, from the room.
  const seatNow = async (bot: string) => (await view(slug)).members.find((member) => member.slug === bot)!.threadId!;
  type Projection = { runs: Array<{ id: string; status: string; userMessageId: string }>; messages: Array<{ id: string; role: string; text: string; creationSource?: string }>; attempts: Array<{ runId: string; nativeThreadId?: string }> };
  const projection = async (threadId: string) => (await withT3Script(t3(), (client) => client.threadProjectionJson(threadId))) as Projection;

  // ---- browser runs (scripts/qa/browser.mjs, a fresh profile each time) ---------------------------
  const web = `http://127.0.0.1:${values["web-port"]}`;
  const json = (label: string, body: string): Step => ({ eval: `JSON.stringify({ label: ${JSON.stringify(label)}, value: (() => { ${body} })() })` });
  const waitUntil = (expression: string, ms = 20_000): Step => ({
    eval: `new Promise((resolve) => { const started = Date.now(); const tick = () => { let ok = false; try { ok = Boolean(${expression}); } catch {} if (ok || Date.now() - started > ${ms}) resolve('noop'); else setTimeout(tick, 200); }; tick(); })`,
  });
  const dark: ReadonlyArray<Step> = [{ dark: true }, { eval: "document.documentElement.classList.toggle('dark', true), 'noop'" }];
  const light: ReadonlyArray<Step> = [{ dark: false }, { eval: "document.documentElement.classList.toggle('dark', false), 'noop'" }];
  const shot = (name: string): ReadonlyArray<Step> => [{ sleep: 600 }, { screenshot: path.join(out, `${name}.png`) }];
  /** A screen in both themes. */
  const both = (name: string): ReadonlyArray<Step> => [...dark, ...shot(`${name}-dark`), ...light, ...shot(`${name}-light`), ...dark];
  // G3 (DESIGN §7): the room's runs of Bot lines between your messages, in feed order: any "Messages from …"
  // caption over one, and each reply's name (a group chat names each Bot's turn: Grok's).
  const captionsJson = (label: string) =>
    json(
      label,
      `const lines = [...document.querySelectorAll('[data-testid=room-feed] :is([data-testid=peer-caption], [data-testid=room-owner], [data-testid=room-reply], [data-testid=room-handoff], [data-testid=room-event])')];
       const runs = []; let run = null; let caption = null;
       for (const node of lines) {
         const id = node.getAttribute('data-testid');
         if (id === 'peer-caption') { caption = { text: node.textContent, role: node.getAttribute('role'), faces: node.querySelectorAll('[data-sender] svg').length }; continue; }
         if (id === 'room-reply' || id === 'room-handoff') {
           if (run === null) { run = { caption, authors: [], replies: [], last: null }; runs.push(run); }
           const author = node.querySelector('[data-author]')?.getAttribute('data-author');
           if (author && !run.authors.includes(author)) run.authors.push(author);
           if (id === 'room-reply') run.replies.push({ author, named: node.querySelector('[data-testid=bot-row-name]') !== null, same: author === run.last });
           run.last = author ?? null;
         } else run = null;
         caption = null;
       }
       return runs;`,
    );
  type CaptionRun = { caption: { text: string; role: string | null; faces: number } | null; authors: Array<string>; replies: Array<{ author: string | null; named: boolean; same: boolean }> };
  const openRoom = (slug: string, wait = "[data-testid=room-feed]"): ReadonlyArray<Step> => [{ goto: `${web}/rooms/${slug}` }, { waitFor: wait }, ...dark, { sleep: 900 }];
  const feedJson = (label: string) =>
    json(
      label,
      `return {
        owners: [...document.querySelectorAll('[data-testid=room-owner]')].map((node) => node.textContent),
        replies: [...document.querySelectorAll('[data-testid=room-reply] [data-author]')].map((node) => ({ author: node.getAttribute('data-author'), text: node.textContent })),
        links: document.querySelectorAll('[data-testid=room-reply] a').length,
        handoffs: [...document.querySelectorAll('[data-testid=room-handoff]')].map((node) => node.textContent),
        events: [...document.querySelectorAll('[data-testid=room-event]')].map((node) => ({ code: node.getAttribute('data-code'), text: node.textContent })),
        pending: document.querySelector('[data-testid=room-pending][data-member], [data-testid=room-pending] [data-member]')?.getAttribute('data-member') ?? null,
        cards: [...document.querySelectorAll('[data-testid=room-card]')].filter((card) => card.querySelector('[data-testid=approval-card]')).map((card) => {
          const box = card.getBoundingClientRect();
          const field = document.querySelector('[data-testid=composer]')?.getBoundingClientRect() ?? null;
          return {
            actions: [...card.querySelectorAll('[data-testid=approval-card] [data-decision]')].map((button) => button.textContent?.trim()),
            tones: [...card.querySelectorAll('[data-testid=approval-card] [data-decision]')].map((button) => button.getAttribute('data-tone')),
            note: card.querySelector('[data-testid=approval-note]')?.textContent ?? null,
            asker: card.querySelector('[data-testid=room-card-asker]')?.textContent ?? null,
            docked: card.closest('[data-testid=room-dock]') !== null && card.closest('[data-testid=room-feed]') === null,
            // In view without scrolling: inside the window and above the composer's field.
            inView: box.top >= 0 && box.bottom <= window.innerHeight && (field === null || box.bottom <= field.top + 24),
          };
        }),
        queued: (() => {
          const queue = document.querySelector('[data-testid=room-queued]');
          const card = document.querySelector('[data-testid=room-dock] [data-testid=approval-card]');
          return queue ? { inDock: queue.closest('[data-testid=room-dock]') !== null, outsideCard: queue.closest('[data-testid=room-card]') === null, belowCard: card !== null && (card.compareDocumentPosition(queue) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0, messages: [...queue.querySelectorAll('[data-testid=room-queued-message]')].map((node) => node.textContent) } : null;
        })(),
        budgetCard: document.querySelector('[data-testid=room-budget-card]') !== null,
        toast: document.querySelector('[data-slot=toast-viewport] > [data-position]')?.textContent ?? null,
        budgetSubtitle: document.querySelector('[data-testid=room-budget-card] h3 + p')?.textContent ?? null,
        composer: document.querySelectorAll('[data-testid=composer]').length,
        input: document.querySelector('[data-testid=composer-input]')?.getAttribute('placeholder') ?? null,
        disabled: document.querySelector('[data-testid=composer-input]')?.disabled ?? null,
        footer: document.querySelector('[data-testid=room-send-line]')?.textContent ?? null,
        detailsToggle: document.querySelector('[data-testid=room-pill-toggle]') !== null,
        modelChip: document.querySelector('[data-testid=model-chip]') !== null,
        feeds: document.querySelectorAll('[data-testid=room-feed]').length,
        state: document.querySelector('[data-testid=room-view]')?.getAttribute('data-room-state') ?? null,
      };`,
    );
  type Feed = {
    owners: Array<string>;
    replies: Array<{ author: string; text: string }>;
    links: number;
    handoffs: Array<string>;
    events: Array<{ code: string; text: string }>;
    pending: string | null;
    cards: Array<{ actions: Array<string>; tones: Array<string | null>; note: string | null; asker: string | null; docked: boolean; inView: boolean }>;
    queued: { inDock: boolean; outsideCard: boolean; belowCard: boolean; messages: Array<string> } | null;
    budgetCard: boolean;
    toast: string | null;
    budgetSubtitle: string | null;
    composer: number;
    input: string | null;
    disabled: boolean | null;
    footer: string | null;
    detailsToggle: boolean;
    modelChip: boolean;
    feeds: number;
    state: string | null;
  };
  const sidebarJson = (label: string) =>
    json(label, `return { rooms: document.querySelectorAll('[data-testid=room-row]').length, section: document.querySelector('[data-testid=rooms-section]') !== null, bots: document.querySelectorAll('[data-testid=roster-row]').length, status: [...document.querySelectorAll('[data-testid=room-row-status]')].map((node) => node.textContent) };`);
  type Sidebar = { rooms: number; section: boolean; bots: number; status: Array<string> };
  const browse = (label: string, steps: ReadonlyArray<Step>): Map<string, unknown> => {
    const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
    if (!link) throw new Error("no pairing link");
    const file = path.join(scratch, `steps-${label}.json`);
    fs.writeFileSync(file, JSON.stringify([{ goto: link }, { waitFor: "[data-testid=app-shell]" }, { sleep: 1500 }, { viewport: [1440, 900] }, ...steps]), { mode: 0o600 });
    let report: Report;
    try {
      report = JSON.parse(execFileSync(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--steps", file, "--timeout", "120000", "--fine-pointer"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })) as Report;
    } catch (error) {
      const stdout = (error as { stdout?: string }).stdout;
      report = stdout ? (JSON.parse(stdout) as Report) : { error: String(error) };
    }
    check(`${label}: the browser run finished with no page errors`, !report.error && (report.pageErrors ?? []).length === 0, report.error ?? report.pageErrors);
    const seen = new Map<string, unknown>();
    for (const value of report.evals ?? []) {
      if (typeof value !== "string" || !value.startsWith('{"label"')) continue;
      const parsed = JSON.parse(value) as { label: string; value: unknown };
      seen.set(parsed.label, parsed.value);
    }
    fs.writeFileSync(path.join(out, `seen-${label}.json`), JSON.stringify(Object.fromEntries(seen), null, 2));
    return seen;
  };

  const holdFile = env.QA_HOLD_FILE!;
  const madeRoom = await control.rooms.create({ name: "Launch crew", purpose: "", bots: ["chief", "writer", "editor"], lead: "chief" });
  if (!madeRoom.ok) throw new Error(madeRoom.error);
  const slug = madeRoom.value.slug;
  const warm = await post(slug, "Hello there.");
  await waitFor("the first reply", async () => (await exchange(slug, warm.id)).find((line) => line.kind === "reply"));
  await idleRoom(slug);
  const needsYou = (title: RegExp) => pushes.filter((push) => title.test(push.title ?? "") && /needs you/.test(push.title ?? "")).length;
  const seatTitle = /^Chief of Staff \(Launch crew\)/;
  const cardIn = async (threadId: () => Promise<string>) => waitFor("the card", async () => {
    const id = await threadId();
    const card = (await withT3Script(t3(), (client) => client.threadChat(id))).pending.approvals.find((approval) => approval.live);
    return card ? { id, requestId: card.requestId } : null;
  }, 70_000);
  const chiefNow = async () => (await view(slug)).members.find((member) => member.slug === "chief")!.threadId!;
  for (const late of [0, 1000, 6000, 10_000, 20_000]) {
    fs.writeFileSync(holdFile, String(late));
    const before = needsYou(seatTitle);
    await post(slug, "[@ChiefOfStaff] /approve run the release script");
    const card = await cardIn(chiefNow);
    const from = Date.now();
    const told = await waitFor("the push", async () => needsYou(seatTitle) > before, 24_000);
    const ms = Date.now() - from;
    await sleep(6000);
    check(`the room's file ${late / 1000} s late: the member's card is pushed, once`, card !== null && told === true && needsYou(seatTitle) === before + 1, { card, pushes: needsYou(seatTitle) - before, ms });
    say(`     ${late / 1000} s late: ${told ? `pushed ${ms} ms after the card was seen` : "no push"}`);
    if (card) await withT3Script(t3(), (client) => client.respond(card.id, card.requestId, "decline"));
    await idleRoom(slug);
  }
  // An ordinary chat's card, as today.
  const own = needsYou(/^Writer needs you/);
  await withT3Script(t3(), (client) => client.send(homes.writer!, "/approve run the release script"));
  const plain = await cardIn(async () => homes.writer!);
  const from = Date.now();
  await waitFor("the ordinary push", async () => needsYou(/^Writer needs you/) > own, 24_000);
  const ms = Date.now() - from;
  await sleep(6000);
  check("an ordinary chat's card is pushed, once", plain !== null && needsYou(/^Writer needs you/) === own + 1, { ms });
  say(`     ordinary: ${ms} ms after the card was seen`);

  say(`screenshots in ${out}`);
} catch (error) {
  exitCode = 1;
  check("the run", false, String((error as Error)?.stack ?? error));
} finally {
  ntfy.close();
  try {
    openbots("stop");
  } catch {
    // already stopped
  }
  if (values.keep) say(`kept ${scratch}`);
  else removeState(scratch);
}
const failed = checks.filter((entry) => !entry.ok).length;
say(JSON.stringify({ checks: checks.length, failed }));
process.exit(1);
