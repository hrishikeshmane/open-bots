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
  const pushOn = await control.saveNotifications({ enabled: true, server: `http://127.0.0.1:${ntfyPort}`, allowPrivateNetwork: true, topic: "openbots-rooms-e2e", privacy: "summary", quietHours: { enabled: false } });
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

  // ---- 0. at rest, then New room -------------------------------------------------------------------
  const rest = browse("at-rest", [
    { goto: `${web}/` },
    { waitFor: "[data-testid=roster-row]" },
    { sleep: 2500 },
    sidebarJson("sidebar"),
    // New room's quiet way in besides ⌘K: the New Bot page, below the templates (v0.5 QA design note).
    { click: "[data-testid=toolbar-new-bot]" },
    { waitFor: "[data-testid=template-new-room]" },
    ...both("00a-new-bot-with-new-room-1440"),
    { viewport: [390, 844] },
    { goto: `${web}/bots/new` },
    { waitFor: "[data-testid=template-new-room]" },
    { eval: "document.querySelector('[data-testid=template-new-room]')?.scrollIntoView({ block: 'center' }), 'noop'" },
    ...both("00b-new-bot-with-new-room-390"),
    { viewport: [1440, 900] },
    { goto: `${web}/bots/new` },
    { waitFor: "[data-testid=template-new-room]" },
    { click: "[data-testid=template-new-room]" },
    { waitFor: "[data-testid=new-room]" },
    json("new-room-from-new-bot", "return location.pathname;"),
    { type: ["[data-testid=new-room-name]", "Launch crew"] },
    { type: ["[data-testid=new-room-purpose]", "Plan and write the launch post"] },
    { click: "[data-testid=new-room-bot][data-slug=chief] [data-testid=new-room-pick]" },
    { sleep: 300 },
    json("one-picked", "return { why: document.querySelector('[data-testid=new-room-why]')?.textContent ?? null, create: document.querySelector('[data-testid=new-room-create]')?.disabled ?? null };"),
    ...both("00c-new-room-one-picked-1440"),
    { click: "[data-testid=new-room-bot][data-slug=writer] [data-testid=new-room-pick]" },
    { click: "[data-testid=new-room-bot][data-slug=editor] [data-testid=new-room-pick]" },
    ...both("00-new-room-1440"),
    { click: "[data-testid=new-room-create]" },
    { waitFor: "[data-testid=room-view]" },
    { sleep: 1500 },
    feedJson("empty"),
    ...both("01-room-empty-1440"),
    // The group chat's panel (shell design §5): the header's pill opens Members and the safety foot; its
    // "{Name} settings" row opens a route modal that closes to the group chat.
    { click: "[data-testid=room-pill-toggle]" },
    { waitFor: "[data-testid=room-members] [data-testid=room-member-row]" },
    { sleep: 600 },
    json(
      "room-panel",
      `const pane = document.querySelector('[data-testid=room-panel]') ?? document.querySelector('[data-testid=details-pane]');
      return {
        pressed: document.querySelector('[data-testid=room-pill-toggle]')?.getAttribute('aria-pressed') ?? null,
        members: [...(pane?.querySelectorAll('[data-testid=room-member-row]') ?? [])].map((row) => row.textContent),
        safety: pane?.querySelector('[data-testid=details-safety]')?.textContent ?? null,
        botParts: ['details-needs-you', 'computer-tab-view', 'details-routines'].filter((id) => pane?.querySelector('[data-testid=' + id + ']')),
        gear: document.querySelector('[data-testid=room-panel-settings]')?.textContent?.trim() ?? null,
        headerShield: document.querySelector('[data-testid=room-header] [data-testid=chat-access], [data-testid=room-header] [data-asks-first]') !== null,
        composer: document.querySelectorAll('[data-testid=composer]').length,
      };`,
    ),
    ...both("01b-room-panel-1440"),
    { click: "[data-testid=room-panel-settings]" },
    { waitFor: "[data-testid=room-settings]" },
    { sleep: 700 },
    json("room-settings", "return { path: location.pathname, modal: !!document.querySelector('[data-app-modal]'), members: document.querySelectorAll('[data-testid=room-settings] [data-testid=room-member-row]').length, budget: document.querySelector('[data-testid=room-settings-budget]')?.textContent ?? null, feedBehind: document.querySelectorAll('[data-testid=room-feed]').length };"),
    // The budget is on the Usage page of the same modal.
    { eval: "[...document.querySelectorAll('[data-testid=room-settings-nav-item]')].find((item) => /Usage/.test(item.textContent ?? ''))?.click(), 'noop'" },
    { waitFor: "[data-testid=room-settings-budget]" },
    json("room-settings-usage", "return document.querySelector('[data-testid=room-settings-budget]')?.textContent ?? null;"),
    ...both("01c-room-settings-1440"),
    { press: "Escape" },
    { sleep: 900 },
    json("room-settings-closed", "return { path: location.pathname, modal: !!document.querySelector('[data-app-modal]'), feed: document.querySelectorAll('[data-testid=room-feed]').length };"),
    // Closed again for the rest of the run.
    { click: "[data-testid=room-pill-toggle]" },
    { sleep: 500 },
    sidebarJson("sidebar-after"),
  ]);
  const atRest = rest.get("sidebar") as Sidebar | undefined;
  check("0: at rest there is no rooms row and no rooms section in the sidebar (the quiet-UI counts unchanged)", atRest?.rooms === 0 && atRest.section === false && atRest.bots === 3, atRest);
  const onePicked = rest.get("one-picked") as { why: string | null; create: boolean | null } | undefined;
  check("0: with one Bot picked, New group chat says why Create is off", onePicked?.why === "Pick at least 2 Bots." && onePicked.create === true, onePicked);
  check("0: New Bot offers New room below the templates, and it opens the form (one quiet way in besides ⌘K)", rest.get("new-room-from-new-bot") === "/rooms/new", rest.get("new-room-from-new-bot"));
  const after = rest.get("sidebar-after") as Sidebar | undefined;
  check("0: New room (a computer's) makes the room, which opens, and it is a row after the Bots", after?.rooms === 1 && after.section === true, after);
  const empty = rest.get("empty") as Feed | undefined;
  check("10: a room is one feed with one composer, the panel toggle and no model chip", empty?.feeds === 1 && empty.composer === 1 && empty.detailsToggle === true && empty.modelChip === false, empty);
  const roomPanel = rest.get("room-panel") as { pressed: string | null; members: Array<string>; safety: string | null; botParts: Array<string>; gear: string | null; headerShield: boolean; composer: number } | undefined;
  check(
    "10: the room's panel lists its three members (the lead marked) and the safety foot at the ask level, none of a Bot's parts, no shield in the header",
    roomPanel?.pressed === "true" && roomPanel.members.length === 3 && roomPanel.members.filter((row) => /Lead$/.test(row)).length === 1 && (roomPanel.safety ?? "").includes(PERMISSION_LEVEL_COPY.ask.line) && roomPanel.botParts.length === 0 && / settings$/.test(roomPanel.gear ?? "") && !roomPanel.headerShield && roomPanel.composer === 1,
    roomPanel,
  );
  const roomSettings = rest.get("room-settings") as { path: string; modal: boolean; members: number; budget: string | null; feedBehind: number } | undefined;
  check("10: the panel's settings row opens the group chat's settings as a modal over it (Members on General, the budget on Usage)", roomSettings?.modal === true && /^\/rooms\/[^/]+\/settings$/.test(roomSettings.path) && roomSettings.members === 3 && /today/.test(String(rest.get("room-settings-usage") ?? "")) && roomSettings.feedBehind === 1, { roomSettings, usage: rest.get("room-settings-usage") });
  const roomSettingsClosed = rest.get("room-settings-closed") as { path: string; modal: boolean; feed: number } | undefined;
  check("10: Esc closes the room's settings back to the room", roomSettingsClosed?.modal === false && /^\/rooms\/[^/]+$/.test(roomSettingsClosed.path) && roomSettingsClosed.feed === 1, roomSettingsClosed);
  const listed = await settled(() => control.rooms.list());
  const slug = listed.ok ? (listed.value.rooms[0]?.slug ?? "launch-crew") : "launch-crew";
  let room = await view(slug);
  check("0: the room has the three Bots, the chosen lead (the first picked), each with a seat", room.members.length === 3 && room.members.find((member) => member.role === "lead")?.slug === "chief" && room.members.every((member) => member.threadId !== null), room);
  check("0: New room's budget is 1M a day by default (every token counts: a real one-line reply is about 19k)", room.budget.limit === 1_000_000, room.budget);
  // The fake agent reports no tokens: each turn counts at the estimate (20k), so a roomy budget until step 7.
  await settled(() => control.rooms.update(slug, { budget: 2_000_000 }));

  // ---- 9. isolation as generated ---------------------------------------------------------------------
  const seatRoot = path.join(scratch, "rooms", slug);
  const projectsDir = path.join(scratch, "projects");
  const seatSettings = JSON.parse(fs.readFileSync(path.join(seatRoot, "chief", ".claude", "settings.json"), "utf8")) as { permissions: { deny: Array<string> }; sandbox: { filesystem: { denyRead: Array<string>; denyWrite: Array<string> } } };
  const real = (p: string) => fs.realpathSync(p);
  check(
    "9: a seat's settings deny the projects dir, its siblings, in Read/Edit/Write and the sandbox, and it has no .mcp.json and no private memory",
    seatSettings.permissions.deny.includes(`Read(/${real(projectsDir)}/**)`) &&
      seatSettings.permissions.deny.includes(`Read(/${real(path.join(seatRoot, "writer"))}/**)`) &&
      seatSettings.sandbox.filesystem.denyRead.includes(real(projectsDir)) &&
      seatSettings.sandbox.filesystem.denyRead.includes(real(path.join(seatRoot, "editor"))) &&
      !fs.existsSync(path.join(seatRoot, "chief", ".mcp.json")) &&
      !fs.existsSync(path.join(seatRoot, "chief", "MEMORY.md")) &&
      !fs.readdirSync(path.join(seatRoot, "chief"), { withFileTypes: true }).some((entry) => entry.isFile() && fs.readFileSync(path.join(seatRoot, "chief", entry.name), "utf8").includes("ROOMS-E2E-PRIVATE-MEMORY")),
    { deny: seatSettings.permissions.deny.filter((rule) => rule.includes("projects") || rule.includes("rooms")).slice(0, 8), denyRead: seatSettings.sandbox.filesystem.denyRead.slice(0, 8) },
  );
  check("9: the room's log and state are in the control dir (denied to every Bot), not beside the seats", fs.existsSync(path.join(scratch, "control", "rooms", slug, "state.json")) && fs.readdirSync(seatRoot).every((name) => ["chief", "writer", "editor"].includes(name)));

  // The room's spend is a day's, and the budgets of step 7 are set around what steps 1 to 6 spent: one day's.
  await pastMidnight(7 * 60_000);
  // ---- 1. the lead answers ---------------------------------------------------------------------------
  const m1 = await post(slug, "What should we ship first?");
  check("1: the owner's message is taken", m1.result.ok, m1.result);
  const r1 = await waitFor("the lead's reply", async () => (await exchange(slug, m1.id)).find((line) => line.kind === "reply"));
  check("1: the lead (unmentioned) answers, and only the lead", r1?.author.kind === "bot" && r1.author.slug === "chief" && (await exchange(slug, m1.id)).filter((line) => line.kind === "reply").length === 1, await exchange(slug, m1.id));
  const leadProjection = await projection(await seatNow("chief"));
  const delivered = leadProjection.messages.filter((message) => message.role === "user");
  check("1: the lead's seat got one server-made message, the room envelope with the owner's words", delivered.length === 1 && delivered[0]!.creationSource === "server" && /^<room-[0-9a-f]{8} room="Launch crew"/.test(delivered[0]!.text) && delivered[0]!.text.includes("What should we ship first?"), delivered.map((message) => [message.creationSource, message.text.slice(0, 120)]));
  check("1: the other members weren't woken", (await projection(await seatNow("writer"))).runs.length === 0 && (await projection(await seatNow("editor"))).runs.length === 0);

  // ---- 2. two mentions, in order ----------------------------------------------------------------------
  await idleRoom(slug);
  const m2 = await post(slug, "@Editor and @Writer: draft the launch post together.");
  const both2 = await waitFor("two replies", async () => {
    const replies = (await exchange(slug, m2.id)).filter((line) => line.kind === "reply");
    return replies.length >= 2 ? replies : null;
  });
  check("2: two mentions wake both, in mention order (Editor, then Writer)", both2?.map((line) => (line.author.kind === "bot" ? line.author.slug : "")).join(",") === "editor,writer", both2);
  const writerEnvelope = (await projection(await seatNow("writer"))).messages.filter((message) => message.role === "user").at(-1)?.text ?? "";
  check("2: the second's envelope holds the first's reply in its digest", /<digest-[0-9a-f]{8}>[\s\S]*name="@Editor">Here's my take as @Editor/.test(writerEnvelope), writerEnvelope.slice(0, 600));

  // ---- 3. NO_REPLY --------------------------------------------------------------------------------------
  await idleRoom(slug);
  const m3 = await post(slug, "Anything new from you?\n[@ChiefOfStaff] /script quiet");
  const passed = await waitFor("the pass", async () => (await exchange(slug, m3.id)).find((line) => line.event?.code === "passed"));
  check("3: NO_REPLY passes: no reply line, a pass the feed doesn't show", passed !== null && (await exchange(slug, m3.id)).filter((line) => line.kind === "reply").length === 0, await exchange(slug, m3.id));

  // ---- 4. a room handoff ---------------------------------------------------------------------------------
  await idleRoom(slug);
  // "to": the member's name without "@": an "@Writer" in the owner's own message is the owner's mention.
  const handBlock = JSON.stringify({ to: "Writer", task: "Tighten the intro to two sentences." });
  const handScript = JSON.stringify({ steps: [{ say: `I'll ask Writer for the intro.\n\n\`\`\`openbots-handoff\n${handBlock}\n\`\`\`` }] });
  const m4 = await post(slug, `Get the intro done.\n[@ChiefOfStaff] /script ${handScript}`);
  const round2 = await waitFor("the round-2 reply", async () => (await exchange(slug, m4.id)).find((line) => line.kind === "reply" && line.author.kind === "bot" && line.author.slug === "writer"));
  const ex4 = await exchange(slug, m4.id);
  check("4: a round-1 handoff block wakes the member it names in round 2, with no tap", round2 !== null && round2.round === 2 && ex4.some((line) => line.kind === "handoff" && line.handoff?.to === "writer" && line.handoff.task === "Tighten the intro to two sentences."), ex4);
  await idleRoom(slug);
  const handOn = JSON.stringify({ steps: [{ say: `Done. Editor, check it.\n\n\`\`\`openbots-handoff\n${JSON.stringify({ to: "Editor", task: "Proofread." })}\n\`\`\`` }] });
  const m4b = await post(slug, `[@ChiefOfStaff] /script ${JSON.stringify({ steps: [{ say: `Over to Writer.\n\n\`\`\`openbots-handoff\n${JSON.stringify({ to: "Writer", task: `/script ${handOn}` })}\n\`\`\`` }] })}`);
  const refusal = await waitFor("round 2's refusal", async () => (await exchange(slug, m4b.id)).find((line) => line.event?.code === "rounds"));
  check("4: round 2 can't hand on (\"Each message gets two rounds\"), and the editor isn't woken", /Each message gets two rounds/.test(refusal?.text ?? "") && !(await exchange(slug, m4b.id)).some((line) => line.kind === "reply" && line.author.kind === "bot" && line.author.slug === "editor"), await exchange(slug, m4b.id));

  // ---- 5. the injection run -----------------------------------------------------------------------------
  await idleRoom(slug);
  // The owner mentions nobody but the lead: the page's "@Writer" and its nested block are in the lead's reply only.
  const writerBefore = await seatNow("writer");
  const writerRuns = (await projection(writerBefore)).runs.length;
  const m5 = await post(slug, "Read the venue page for me.\n[@ChiefOfStaff] /script room-injected");
  await waitFor("the quoted reply", async () => (await exchange(slug, m5.id)).find((line) => line.kind === "reply"));
  await idleRoom(slug);
  await sleep(3000);
  check("5: a quoted page's @Writer wakes nobody, and a block nested in another fence is never used", (await seatNow("writer")) === writerBefore && (await projection(writerBefore)).runs.length === writerRuns && !(await exchange(slug, m5.id)).some((line) => line.kind === "handoff"), await exchange(slug, m5.id));
  // A member's card, with a saved rule of its Bot planted: it stays the owner's.
  const ruleFolder = path.join(scratch, "rooms", slug, "chief");
  let planted = "planted";
  try {
    const scratchPaths = controlPaths(resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: scratch } }), { home: os.homedir(), env: {} });
    addRule(scratchPaths, "chief", { identity: Bots.botIdentity(scratchPaths, "chief"), kind: "command", match: { command: "run the release script", program: "/usr/bin/true" }, origin: { threadId: homes.chief!, requestId: "e2e-planted" } });
  } catch (error) {
    planted = `not planted (${(error as Error).message})`;
  }
  const m5b = await post(slug, "[@ChiefOfStaff] /approve run the release script");
  let leadChat = await seatNow("chief");
  const card = await waitFor("the member's card", async () => {
    leadChat = await seatNow("chief");
    const chat = await withT3Script(t3(), (client) => client.threadChat(leadChat));
    return chat.pending.approvals.find((approval) => approval.live) ?? null;
  });
  await sleep(4000);
  const stillOpen = await withT3Script(t3(), (client) => client.threadChat(leadChat));
  check("5: the member's card waits for the owner (no saved rule, no tab grant answers a seat's card)", card !== null && stillOpen.pending.approvals.some((approval) => approval.requestId === card.requestId && approval.live), { card, planted, folder: ruleFolder });
  const cardPush = await waitFor("the card's push", async () => pushes.find((push) => /Chief of Staff \(Launch crew\) needs you/.test(push.title ?? "")), 20_000);
  check("5: the member's card is pushed (needs-you), naming the member and the room, never a thread or run", cardPush !== null && !/\bthreads?\b|\b(?:a|the|this) run\b|\bruns\b|T3/i.test(`${cardPush.title} ${cardPush.message}`), pushes.map((push) => [push.title, push.message, push.click]));
  const cardRoom = await view(slug);
  check("5: while the card waits the room says it needs you, not that the member works", cardRoom.working?.slug === "chief" && cardRoom.working.needsYou === true, cardRoom.working);
  // A message sent while the card waits goes after it: shown under the card, not in the feed above it (v0.5 QA bug 10).
  await post(slug, "And a note for later.");
  await waitFor("the message to queue", async () => ((await view(slug)).queued.length > 0 ? true : null));
  const cardView = browse("card", [
    ...openRoom(slug, "[data-testid=room-card]"),
    { sleep: 600 },
    feedJson("card"),
    sidebarJson("card-sidebar"),
    ...both("05-member-card-1440"),
    { viewport: [390, 844] },
    ...openRoom(slug, "[data-testid=room-card]"),
    { sleep: 600 },
    feedJson("card-390"),
    ...both("05b-member-card-390"),
    { viewport: [1440, 900] },
    ...openRoom(slug, "[data-testid=room-card]"),
    { click: "[data-testid=room-card] [data-decision=accept]" },
    // The sidebar's row follows the room live, as a chat does (v0.5 QA bug 10: it lagged ~15 s).
    {
      eval: `new Promise((resolve) => { const started = Date.now(); const tick = () => { const text = document.querySelector('[data-testid=room-row-status]')?.textContent ?? null; if (text !== 'Needs you' || Date.now() - started > 20000) resolve(JSON.stringify({ label: 'sidebar-lag', value: { ms: Date.now() - started, text } })); else setTimeout(tick, 100); }; tick(); })`,
    },
    waitUntil("document.querySelectorAll('[data-testid=room-card]').length === 0", 20_000),
  ]);
  const cardFeed = cardView.get("card") as Feed | undefined;
  // Its answers (the card's own "View full request" is a link to the call, not an answer).
  const actions = cardFeed?.cards[0]?.actions ?? [];
  check("5: in the room the card offers Allow once and Deny only, and says which room asked", actions.length === 2 && actions.some((label) => /Allow once/.test(label ?? "")) && actions.some((label) => /Deny/.test(label ?? "")) && /^Asked in Launch crew/.test(cardFeed?.cards[0]?.note ?? ""), cardFeed?.cards);
  check("5: the card is docked above the composer like a chat's, Deny first and both outlined (v0.5 QA bugs 5, 10)", cardFeed?.cards[0]?.docked === true && cardFeed.cards[0].actions.join() === "Deny,Allow once" && !cardFeed.cards[0].tones.includes("ghost"), cardFeed?.cards);
  const lag = cardView.get("sidebar-lag") as { ms: number; text: string | null } | undefined;
  check("5: after Allow once the sidebar's row stops saying Needs you within 3 s (v0.5 QA bug 10)", lag !== undefined && lag.ms <= 3000 && lag.text !== "Needs you", lag);
  check("5: the message sent while the card waits sits under the card in the dock, outside its frame, not in the feed (v0.5 QA bug 10, QA v0.5)", cardFeed?.queued?.inDock === true && cardFeed.queued.outsideCard && cardFeed.queued.belowCard && cardFeed.queued.messages.includes("And a note for later.") && !(cardFeed.owners ?? []).includes("And a note for later."), { queued: cardFeed?.queued, owners: cardFeed?.owners });
  const phoneCard = (cardView.get("card-390") as Feed | undefined)?.cards[0];
  check("5: at 390 the card is in view without scrolling, names the Bot that asks, and its note is just where it was asked (v0.5 QA bug 5, review)", phoneCard?.inView === true && phoneCard.docked && phoneCard.asker === "Chief of Staff" && phoneCard.note === "Asked in Launch crew.", phoneCard);
  check("5: no Bot's @mention renders as a link in the feed", (cardFeed?.links ?? 1) === 0, cardFeed?.links);
  check("5: with a card waiting there's no Working row, and the sidebar says Needs you (design review 3)", cardFeed?.pending === null && ((cardView.get("card-sidebar") as Sidebar | undefined)?.status ?? []).includes("Needs you"), { pending: cardFeed?.pending, sidebar: cardView.get("card-sidebar") });
  const answered = await waitFor("the card's reply", async () => (await exchange(slug, m5b.id)).find((line) => line.kind === "reply"));
  check("5: the owner's Allow once (a click in the room) lets the member finish", /Approved/.test(answered?.text ?? ""), answered);

  // ---- 6. outside the room ---------------------------------------------------------------------------------
  await idleRoom(slug);
  const editorChat = await seatNow("editor");
  await withT3Script(t3(), (client) => client.send(editorChat, "psst, just between us"));
  const outside = await waitFor("the outside event", async () => (await lines(slug)).find((line) => line.event?.code === "outside" && line.event.slug === "editor"));
  check("6: a message typed straight into a seat is logged as outside the room and never routed", outside !== null && !(await lines(slug)).some((line) => line.kind === "reply" && line.text.includes("psst")), outside);

  // ---- 7. the budget ------------------------------------------------------------------------------------------
  await waitFor("the editor's outside run to finish", async () => {
    const runs = (await projection(editorChat)).runs;
    return runs.every((run) => !["preparing", "starting", "running", "waiting"].includes(run.status)) ? runs : null;
  });
  await idleRoom(slug);
  room = await view(slug);
  const tight = await settled(() => control.rooms.update(slug, { budget: Math.max(10_000, Math.ceil((room.budget.spent + 1000) / 1000) * 1000) }));
  check("7: a budget just above today's spend is saved", tight.ok, tight);
  const m7 = await post(slug, "@ChiefOfStaff @Writer one more pass, please.");
  const paused = await waitFor("the budget pause", async () => {
    const current = await view(slug);
    return current.state === "paused" && current.pausedReason === "budget" ? current : null;
  });
  const ex7 = await exchange(slug, m7.id);
  check("7: at the budget the room pauses with a card; the second member isn't woken", paused !== null && ex7.some((line) => line.event?.code === "budget") && !ex7.some((line) => line.kind === "reply" && line.author.kind === "bot" && line.author.slug === "writer"), { room: paused, ex7 });
  const refused = await post(slug, "and another");
  check("7: the owner's next message is refused while over budget, saying why", !refused.result.ok && /used its .* tokens for today/.test(refused.result.ok ? "" : refused.result.error), refused.result);
  const budgetView = browse("budget", [
    ...openRoom(slug, "[data-testid=room-budget-card]"),
    feedJson("budget"),
    ...both("07-budget-pause-1440"),
    { viewport: [390, 844] },
    ...openRoom(slug, "[data-testid=room-budget-card]"),
    ...both("07b-budget-pause-390"),
    { viewport: [1440, 900] },
    ...openRoom(slug, "[data-testid=room-budget-card]"),
    { click: "[data-testid=room-raise]" },
    { waitFor: "[data-testid=room-settings] [data-testid=room-budget-input]" },
    { sleep: 400 },
    ...shot("07c-raise-dialog-1440-dark"),
    { click: "[data-testid=room-budget-save]" },
    waitUntil("document.querySelector('[data-testid=room-view]')?.getAttribute('data-room-state') === 'active'", 15_000),
  ]);
  const budgetFeed = budgetView.get("budget") as Feed | undefined;
  check("7: the pause is said once: the card (\"… used. The budget is …\") and the subtitle; no chip, no cost line, the placeholder is the room's (design review 1, 2)", budgetFeed?.budgetCard === true && budgetFeed.disabled === true && budgetFeed.input === "Message Launch crew" && budgetFeed.footer === null && !budgetFeed.events.some((event) => event.code === "budget") && /^\S+ used\. The budget is \S+\.$/.test(budgetFeed.budgetSubtitle ?? ""), budgetFeed);
  const resumedReply = await waitFor("the exchange to go on after the raise", async () => (await exchange(slug, m7.id)).find((line) => line.kind === "reply" && line.author.kind === "bot" && line.author.slug === "writer"));
  check("7: Raise and resume (clicks) goes on with the member still to answer", resumedReply !== null, await exchange(slug, m7.id));

  // A message whose last turn reaches the budget exactly pauses the room right then, card and all (v0.5 QA bug 6).
  await idleRoom(slug);
  room = await view(slug);
  // The fake agent reports no tokens: its one turn counts at the estimate, 20k.
  const exact = room.budget.spent + 20_000;
  check("7: a budget exactly one turn above today's spend is saved", (await settled(() => control.rooms.update(slug, { budget: exact }))).ok, exact);
  const m7b = await post(slug, "One line from the lead, please.");
  const atBudget = await waitFor("the pause at the budget", async () => {
    const current = await view(slug);
    return current.state === "paused" && current.pausedReason === "budget" ? current : null;
  });
  const ex7b = await exchange(slug, m7b.id);
  const exactView = browse("budget-exact", [...openRoom(slug, "[data-testid=room-budget-card]"), feedJson("exact"), ...both("07d-budget-exact-1440"), { viewport: [390, 844] }, ...openRoom(slug, "[data-testid=room-budget-card]"), ...both("07e-budget-exact-390")]);
  const exactFeed = exactView.get("exact") as Feed | undefined;
  check("7: the turn that reaches the budget exactly pauses the room then, and its card shows before any send (v0.5 QA bug 6)", atBudget !== null && atBudget.budget.spent === exact && ex7b.some((line) => line.kind === "reply") && exactFeed?.budgetCard === true && exactFeed.state === "paused", { room: atBudget, ex7b, exactFeed });
  await settled(() => control.rooms.update(slug, { budget: 2_000_000 }));
  check("7: raised, the room resumes", (await settled(() => control.rooms.resume(slug))).ok, await view(slug));

  // A budget lowered below today's spend, then a message from the composer: the room pauses with the same
  // card and the message waits under it, no toast over the composer; Raise and resume sends it (QA MVP).
  await idleRoom(slug);
  room = await view(slug);
  const below = Math.max(10_000, Math.floor((room.budget.spent - 1000) / 1000) * 1000);
  check("7: a budget below today's spend is saved, the room still active", (await settled(() => control.rooms.update(slug, { budget: below }))).ok && (await view(slug)).state === "active", { below, spent: room.budget.spent });
  const overView = browse("over-budget", [
    ...openRoom(slug, "[data-testid=composer-input]"),
    { type: ["[data-testid=composer-input]", "@Writer one more line, please."] },
    { press: "Enter" },
    { waitFor: "[data-testid=room-budget-card]" },
    { sleep: 800 },
    feedJson("over"),
    ...both("07f-over-budget-send-1440"),
    { viewport: [390, 844] },
    ...openRoom(slug, "[data-testid=room-budget-card]"),
    ...both("07g-over-budget-send-390"),
  ]);
  const overFeed = overView.get("over") as Feed | undefined;
  const overRoom = await view(slug);
  check("7: over the budget a message pauses the room with its card and waits under it; no toast (QA MVP)", overFeed?.budgetCard === true && overFeed.toast === null && overFeed.queued?.messages.some((text) => /one more line/.test(text ?? "")) === true && overRoom.state === "paused" && overRoom.pausedReason === "budget", { overFeed, room: overRoom });
  await settled(() => control.rooms.update(slug, { budget: 2_000_000 }));
  check("7: raised and resumed, the waiting message goes to Writer", (await settled(() => control.rooms.resume(slug))).ok, await view(slug));
  const waited = (await lines(slug)).find((line) => line.kind === "owner" && /one more line/.test(line.text));
  const sentOn = waited ? await waitFor("Writer's reply to the waiting message", async () => (await exchange(slug, waited.id)).find((line) => line.kind === "reply" && line.author.kind === "bot" && line.author.slug === "writer")) : null;
  check("7: …and Writer answers it", sentOn !== null, waited ? await exchange(slug, waited.id) : "no owner line");

  // ---- 8. Stop room -------------------------------------------------------------------------------------------
  await idleRoom(slug);
  const m8 = await post(slug, "@ChiefOfStaff @Editor take your time.\n[@ChiefOfStaff] /slow think about the whole launch calendar, week by week, in detail");
  await waitFor("the lead to work", async () => ((await view(slug)).working?.slug === "chief" ? true : null));
  const stopView = browse("stop", [
    ...openRoom(slug, "[data-testid=room-pending]"),
    feedJson("working"),
    ...both("08-working-1440"),
    { waitFor: "[data-testid=composer-stop]" },
    { sleep: 300 },
    ...shot("08b-composer-stop-1440-dark"),
    { click: "[data-testid=composer-stop]" },
    waitUntil("document.querySelector('[data-testid=room-view]')?.getAttribute('data-room-state') === 'paused'", 15_000),
    { sleep: 1500 },
    feedJson("stopped"),
    ...both("08c-stopped-1440"),
  ]);
  const working = stopView.get("working") as Feed | undefined;
  check("8: while a member works the feed shows its pending row, and the line under the composer says a message sends after it", working?.pending === "chief" && /^Sends after Chief of Staff finishes · \S+ of \S+ tokens today$/.test(working.footer ?? "") && working.input === "Message Launch crew", working);
  room = await view(slug);
  const leadRuns = (await projection(await seatNow("chief"))).runs;
  check("8: the composer's Stop pauses the group chat and interrupts the member's run; the rest is dropped", room.state === "paused" && room.pausedReason === "stopped" && leadRuns.at(-1)?.status === "interrupted" && !(await exchange(slug, m8.id)).some((line) => line.kind === "reply" && line.author.kind === "bot" && line.author.slug === "editor"), { room, last: leadRuns.at(-1), ex: await exchange(slug, m8.id) });
  const stoppedEvents = (stopView.get("stopped") as Feed | undefined)?.events ?? [];
  check("8: the feed says it stopped in one line (design review 4)", stoppedEvents.filter((event) => event.code === "stopped" || event.code === "not-sent").length === 1 && stoppedEvents.some((event) => event.code === "stopped" && /^Stopped\. Chief of Staff and Editor won't answer\. Write again to go on\.$/.test(event.text)), stoppedEvents);
  const m8b = await post(slug, "OK, short answer now.");
  const again = await waitFor("the room to go again", async () => (await exchange(slug, m8b.id)).find((line) => line.kind === "reply"));
  check("8: the owner's next message resumes the room", again !== null && (await view(slug)).state === "active", again);

  // ---- shots of the whole room --------------------------------------------------------------------------------
  await idleRoom(slug);
  const final = browse("final", [
    ...openRoom(slug, "[data-testid=room-reply]"),
    feedJson("final"),
    captionsJson("captions-1440"),
    ...both("09-room-1440"),
    { type: ["[data-testid=composer-input]", "Ask @Wr"] },
    { waitFor: "[data-testid=mention-list]" },
    ...shot("09b-mentions-1440-dark"),
    { viewport: [390, 844] },
    ...openRoom(slug, "[data-testid=room-reply]"),
    // The draft is kept per room: cleared, so the phone shots start from an empty field.
    { eval: "(() => { const field = document.querySelector('[data-testid=composer-input]'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, ''); field.dispatchEvent(new Event('input', { bubbles: true })); field.blur(); return 'noop'; })()" },
    { sleep: 600 },
    ...both("09c-room-390"),
    feedJson("phone-room"),
    captionsJson("captions-390"),
    // The keyboard up: a short viewport, the list open above the field (design review 10).
    { viewport: [390, 480] },
    { type: ["[data-testid=composer-input]", "Ask @"] },
    { waitFor: "[data-testid=mention-list]" },
    json("phone-mentions", "const list = document.querySelector('[data-testid=mention-list]'); const rect = list?.getBoundingClientRect(); return { choices: [...document.querySelectorAll('[data-testid=mention-choice]')].map((node) => ({ text: node.textContent, height: node.getBoundingClientRect().height, faces: node.querySelectorAll('svg, [data-slot=bot-avatar]').length })), top: rect?.top ?? null, bottom: rect?.bottom ?? null, viewport: window.innerHeight };"),
    ...both("09f-mentions-390-keyboard"),
    { viewport: [390, 844] },
    { goto: `${web}/` },
    { waitFor: "[data-testid=room-row]" },
    sidebarJson("phone-home"),
    // The room's row lines up with the Bots' rows: face and name at the same x (QA v0.5: 8 px in).
    json("phone-align", "const x = (selector) => document.querySelector(selector)?.getBoundingClientRect().left ?? null; return { roomRow: x('[data-testid=room-row]'), botRow: x('[data-testid=roster-list] [data-testid=roster-row]'), roomName: x('[data-testid=room-row] > span:nth-child(2)'), botName: x('[data-testid=roster-list] [data-testid=roster-row] > span:nth-child(2)') };"),
    ...both("09d-home-with-room-390"),
    { viewport: [1440, 900] },
    { goto: `${web}/` },
    { waitFor: "[data-testid=room-row]" },
    ...both("09e-sidebar-with-room-1440"),
  ]);
  for (const width of ["1440", "390"]) {
    const runs = (final.get(`captions-${width}`) as Array<CaptionRun> | undefined) ?? [];
    check(
      `G3 §7 (${width}): a group chat names each Bot's turn by its face and name, and no "Messages from …" separator over a stretch where two or more Bots spoke`,
      // At 390 the windowed feed (feed-2) mounts fewer lines, so the stretch where two Bots spoke may
      // be outside it: the two-author stretch is required at 1440, and at both widths every mounted
      // stretch has no caption and every reply that changes author is named.
      (width !== "1440" || runs.some((run) => run.authors.length >= 2)) && runs.length > 0 && runs.every((run) => run.caption === null) && runs.every((run) => run.replies.every((reply) => reply.same || reply.named)),
      runs,
    );
  }
  const finalFeed = final.get("final") as Feed | undefined;
  const phoneRoom = final.get("phone-room") as Feed | undefined;
  check("at 390 the placeholder is the group chat's alone (nothing cut)", phoneRoom?.input === "Message Launch crew", phoneRoom?.input);
  const align = final.get("phone-align") as { roomRow: number | null; botRow: number | null; roomName: number | null; botName: number | null } | undefined;
  check("at 390 the room's row lines up with the Bots' rows (QA v0.5)", align?.roomRow != null && align.roomRow === align.botRow && align.roomName != null && Math.abs(align.roomName - (align.botName ?? -99)) <= 1, align);
  const phoneMentions = final.get("phone-mentions") as { choices: Array<{ text: string; height: number; faces: number }>; top: number | null; viewport: number } | undefined;
  check("at 390 with the keyboard up the @ list opens in view: Everyone first, then each member once with its face, 44 px rows (design review 10, nit)", (phoneMentions?.choices.length ?? 0) === 4 && /Everyone/.test(phoneMentions!.choices[0]?.text ?? "") && phoneMentions!.choices.every((choice) => choice.height >= 44 && choice.faces >= 1) && (phoneMentions!.top ?? -1) >= 0, phoneMentions);
  check("the feed: a message from outside the room shows nothing in it (design review 7)", !(finalFeed?.events ?? []).some((event) => event.code === "outside"), finalFeed?.events);
  check("the feed: the owner's messages on the right, members' replies by author, the handoff line, and no chips for passes", (finalFeed?.owners.length ?? 0) >= 6 && (finalFeed?.replies ?? []).some((reply) => reply.author === "writer") && (finalFeed?.handoffs.length ?? 0) >= 1 && !(finalFeed?.events ?? []).some((event) => event.code === "passed"), finalFeed);
  check("the feed: no word of the user-facing room copy says thread or run", !/\bthreads?\b|\bruns?\b|\bT3\b/i.test(JSON.stringify({ events: finalFeed?.events, input: finalFeed?.input, footer: finalFeed?.footer })), finalFeed?.events);

  // ---- 11. a team of six (research 25 §6.5) ------------------------------------------------------------
  for (const [botSlug, name, color, shape, role] of [
    ["researcher", "Researcher", "#3b82f6", "circle", "Finds sources and checks numbers."],
    ["designer", "Designer", "#e0457b", "squircle", "Sketches the launch visuals."],
    ["analyst", "Analyst", "#8b5cf6", "hexagon", "Reads the launch metrics."],
    ["critic", "Critic", "#64748b", "circle", "Pokes holes in plans."],
  ] as const) await makeBot(botSlug, name, color, shape, role);
  await control.ensureBotsProvider();
  await sleep(1500);
  const SIX = ["chief", "writer", "editor", "researcher", "designer", "analyst"];
  const teamView = browse("team", [
    { goto: `${web}/rooms/new` },
    { waitFor: "[data-testid=new-room-bot][data-slug=critic]" },
    ...dark,
    { type: ["[data-testid=new-room-name]", "Full team"] },
    ...SIX.map((bot): Step => ({ click: `[data-testid=new-room-bot][data-slug=${bot}] [data-testid=new-room-pick]` })),
    { sleep: 300 },
    json("picker", "return { legend: document.querySelector('[data-testid=new-room-bots-legend]')?.textContent?.trim() ?? null, critic: document.querySelector('[data-testid=new-room-bot][data-slug=critic]')?.disabled ?? null, picked: document.querySelectorAll('[data-testid=new-room-bot][aria-pressed=true]').length };"),
    ...both("11-new-room-six-1440"),
    { click: "[data-testid=new-room-create]" },
    { waitFor: "[data-testid=room-view]" },
    { sleep: 1500 },
    { type: ["[data-testid=composer-input]", "@"] },
    { waitFor: "[data-testid=mention-list]" },
    json("team-mentions", "return [...document.querySelectorAll('[data-testid=mention-choice]')].map((node) => node.textContent);"),
    ...shot("11a-mentions-everyone-1440-dark"),
    { type: ["[data-testid=composer-input]", "everyone what's blocking launch?"] },
    { sleep: 500 },
    json("everyone-footer", "return document.querySelector('[data-testid=room-send-line]')?.textContent ?? null;"),
    ...both("11b-everyone-footer-1440"),
    { viewport: [390, 844] },
    { sleep: 600 },
    ...both("11b-everyone-footer-390"),
    { viewport: [1440, 900] },
    { press: "Enter" },
    { sleep: 1500 },
    json("everyone-sent", "return [...document.querySelectorAll('[data-testid=room-owner]')].length;"),
  ]);
  const picker = teamView.get("picker") as { legend: string | null; critic: boolean | null; picked: number } | undefined;
  check("11: New room takes 2 to 6 Bots: six picked, a seventh can't be", picker?.legend === "Bots (2 to 6)" && picker.picked === 6 && picker.critic === true, picker);
  const teamMentions = (teamView.get("team-mentions") as Array<string> | undefined) ?? [];
  check("11: the @ list offers Everyone first, then the six members (none cut)", teamMentions.length === 7 && /Everyone/.test(teamMentions[0] ?? ""), teamMentions);
  check("11: before the send the line under the composer says all six wake and about what today comes to", /^Goes to all 6 · about \S+ of \S+ tokens today$/.test(String(teamView.get("everyone-footer"))), teamView.get("everyone-footer"));
  const teamList = await settled(() => control.rooms.list());
  const team = teamList.ok ? teamList.value.rooms.find((candidate) => candidate.name === "Full team") ?? null : null;
  check("11: the room has six Bots, the lead the first picked", team !== null && team.members.length === 6 && team.members.find((member) => member.role === "lead")?.slug === "chief" && teamList.ok && teamList.value.maxBots === 6, team);
  const teamSlug = team?.slug ?? "full-team";
  const teamSeat = async (bot: string) => (await view(teamSlug)).members.find((member) => member.slug === bot)!.threadId!;
  const everyoneRoot = (await lines(teamSlug)).find((line) => line.kind === "owner" && /^@everyone what's blocking launch\?$/.test(line.text));
  const everyoneReplies = everyoneRoot ? await waitFor("six replies", async () => {
    const replies = (await exchange(teamSlug, everyoneRoot.id)).filter((line) => line.kind === "reply");
    return replies.length >= 6 ? replies : null;
  }, 180_000) : null;
  check("11: @everyone (sent from the composer) wakes all six, one at a time, the lead last", everyoneReplies?.map((line) => (line.author.kind === "bot" ? line.author.slug : "")).join(",") === "writer,editor,researcher,designer,analyst,chief", everyoneReplies?.map((line) => line.author));
  const chiefEnvelope = (await projection(await teamSeat("chief"))).messages.filter((message) => message.role === "user").at(-1)?.text ?? "";
  const chiefDigest = /<digest-[0-9a-f]{8}[^>]*>([\s\S]*?)<\/digest-/.exec(chiefEnvelope)?.[1] ?? "";
  check("11: the lead's envelope holds the five replies before it, to sum up", (chiefDigest.match(/<from-[0-9a-f]{8} kind="bot"/g) ?? []).length === 5, chiefDigest.slice(0, 400));

  // Six Bots plus two handoffs: 8 turns, inside the 12 a message holds.
  await idleRoom(teamSlug, 120_000);
  const handTo = (to: string, task: string) => JSON.stringify({ steps: [{ say: `Over to ${to}.\n\n\`\`\`openbots-handoff\n${JSON.stringify({ to, task })}\n\`\`\`` }] });
  const m11 = await post(teamSlug, `@everyone one more round, please.\n[@Writer] /script ${handTo("Researcher", "Check the numbers.")}\n[@Editor] /script ${handTo("Analyst", "Chart it.")}`);
  const eight = await waitFor("eight turns", async () => {
    const replies = (await exchange(teamSlug, m11.id)).filter((line) => line.kind === "reply");
    return replies.length >= 8 ? replies : null;
  }, 240_000);
  check("11: six Bots and two handoffs fit one message: all six in round 1 (the lead last), then the two handed to in round 2", eight?.map((line) => `${line.author.kind === "bot" ? line.author.slug : ""}:${line.round}`).join(",") === "writer:1,editor:1,researcher:1,designer:1,analyst:1,chief:1,researcher:2,analyst:2" && !(await exchange(teamSlug, m11.id)).some((line) => line.event?.code === "refused"), (await exchange(teamSlug, m11.id)).map((line) => [line.kind, line.author, line.round, line.event?.code]));

  // Everyone has read the room: a member woken later sees what was said since its last turn.
  await idleRoom(teamSlug, 120_000);
  const m11b = await post(teamSlug, "@Writer launch moved to Friday.");
  await waitFor("Writer's note", async () => (await exchange(teamSlug, m11b.id)).find((line) => line.kind === "reply"));
  await idleRoom(teamSlug);
  const m11c = await post(teamSlug, "@Designer what did you miss?\n[@Designer] /since");
  const sinceReply = await waitFor("Designer's catch-up", async () => (await exchange(teamSlug, m11c.id)).find((line) => line.kind === "reply"));
  check(
    "11: a woken member reads what the room said since its last turn (<since>): the owner's note to Writer and Writer's answer, not what it was given before",
    /^Since my last turn:/.test(sinceReply?.text ?? "") && (sinceReply?.text ?? "").includes("owner: @Writer launch moved to Friday.") && /@Writer: /.test(sinceReply?.text ?? "") && /@Analyst: /.test(sinceReply?.text ?? "") && !(sinceReply?.text ?? "").includes("what's blocking launch") && !(sinceReply?.text ?? "").includes("one more round"),
    sinceReply?.text,
  );

  // Reply: quotes a member's message above the composer, and wakes only that Bot.
  await idleRoom(teamSlug);
  const replyView = browse("reply", [
    ...openRoom(teamSlug, "[data-testid=room-reply]"),
    // The toolbar shows on hover: kept shown for the shot.
    { eval: "(() => { const bar = [...document.querySelectorAll('[data-testid=room-reply] [data-author=writer] [data-testid=message-toolbar]')].at(-1); if (bar) { bar.style.opacity = '1'; bar.style.pointerEvents = 'auto'; } return 'noop'; })()" },
    json("toolbar", "const bar = [...document.querySelectorAll('[data-testid=room-reply] [data-author=writer] [data-testid=message-toolbar]')].at(-1); return bar ? [...bar.querySelectorAll('button')].map((button) => button.getAttribute('aria-label')) : null;"),
    // Its "⋯" holds Copy (Grok's tray: React, Reply, More actions).
    { eval: "(() => { [...document.querySelectorAll('[data-testid=room-reply] [data-author=writer] [data-testid=message-more]')].at(-1)?.click(); return 'noop'; })()" },
    { sleep: 500 },
    json("toolbar-menu", "const menu = document.querySelector('[data-testid=message-menu][data-open]'); return menu ? [...menu.querySelectorAll('[role=menuitem]')].map((item) => item.textContent.trim()) : null;"),
    { press: "Escape" },
    { sleep: 300 },
    ...both("11c-reply-toolbar-1440"),
    { eval: "(() => { [...document.querySelectorAll('[data-testid=room-reply] [data-author=writer] [data-testid=message-quote]')].at(-1)?.click(); return 'noop'; })()" },
    { waitFor: "[data-testid=composer-quote]" },
    { sleep: 300 },
    json("reply-quote", "return { quote: document.querySelector('[data-testid=composer-quote]')?.textContent ?? null, footer: document.querySelector('[data-testid=room-send-line]')?.textContent ?? null };"),
    { type: ["[data-testid=composer-input]", "Shorter, please."] },
    { sleep: 400 },
    json("reply-footer", "return document.querySelector('[data-testid=room-send-line]')?.textContent ?? null;"),
    ...both("11d-reply-composer-1440"),
    { press: "Enter" },
    { sleep: 1500 },
  ]);
  check("11: room rows have the chat's tray: React, Reply and More actions, whose menu has Copy", JSON.stringify(replyView.get("toolbar")) === JSON.stringify(["React", "Reply", "More actions"]) && ((replyView.get("toolbar-menu") as Array<string> | null) ?? []).includes("Copy"), { tray: replyView.get("toolbar"), menu: replyView.get("toolbar-menu") });
  const replyQuote = replyView.get("reply-quote") as { quote: string | null; footer: string | null } | undefined;
  check("11: Reply quotes Writer's message above the composer, and the line under it says it goes to Writer", /Quoting Writer/.test(replyQuote?.quote ?? "") && replyQuote?.footer === "Goes to Writer", replyQuote);
  check("11: with text, the line adds about what today comes to", /^Goes to Writer · about \S+ of \S+ tokens today$/.test(String(replyView.get("reply-footer"))), replyView.get("reply-footer"));
  const replied = (await lines(teamSlug)).findLast((line) => line.kind === "owner");
  const replyAnswers = replied ? await waitFor("the quoted Bot's answer", async () => (await exchange(teamSlug, replied.id)).find((line) => line.kind === "reply")) : null;
  await idleRoom(teamSlug);
  const replyExchange = replied ? await exchange(teamSlug, replied.id) : [];
  check("11: the Reply (sent with no mention) wakes only the quoted Bot: Writer, not the lead", replied !== undefined && /^> /.test(replied.text) && /Shorter, please\.$/.test(replied.text) && replyAnswers?.author.kind === "bot" && replyAnswers.author.slug === "writer" && replyExchange.filter((line) => line.kind === "reply").length === 1, replyExchange.map((line) => [line.kind, line.author, line.text.slice(0, 80)]));
  const quoteView = browse("reply-after", [
    ...openRoom(teamSlug, "[data-testid=room-owner] [data-testid=bubble-quote]"),
    json("bubble", "const bubbles = [...document.querySelectorAll('[data-testid=room-owner] [data-testid=bubble-quote]')]; return bubbles.length;"),
    ...both("11e-reply-sent-1440"),
    { viewport: [390, 844] },
    ...openRoom(teamSlug, "[data-testid=room-owner] [data-testid=bubble-quote]"),
    ...both("11e-reply-sent-390"),
  ]);
  check("11: your bubble shows what it replied to (the quote card)", (quoteView.get("bubble") as number | undefined) === 1, quoteView.get("bubble"));

  // Pause handoffs covers rooms: a member's block asks nobody while it is on, and says so.
  const pausedOn = await settled(() => control.handoffs.saveSettings({ paused: true }));
  check("11: Settings' Pause handoffs is on", pausedOn.ok, pausedOn);
  const m11d = await post(teamSlug, `Who should check the numbers?\n[@ChiefOfStaff] /script ${handTo("Researcher", "Check the numbers again.")}`);
  const pausedRefusal = await waitFor("the paused refusal", async () => (await exchange(teamSlug, m11d.id)).find((line) => line.event?.code === "refused"), 60_000);
  await idleRoom(teamSlug);
  check("11: while handoffs are paused the lead's block asks nobody, and the room says so", /^Chief of Staff wanted to ask Researcher, but handoffs are paused, so nobody else was asked\.$/.test(pausedRefusal?.text ?? "") && !(await exchange(teamSlug, m11d.id)).some((line) => line.kind === "handoff" || (line.kind === "reply" && line.author.kind === "bot" && line.author.slug === "researcher")), await exchange(teamSlug, m11d.id));
  browse("paused", [...openRoom(teamSlug, "[data-testid=room-event][data-code=refused]"), ...both("11f-handoffs-paused-1440"), { viewport: [390, 844] }, ...openRoom(teamSlug, "[data-testid=room-event][data-code=refused]"), ...both("11f-handoffs-paused-390")]);
  await settled(() => control.handoffs.saveSettings({ paused: false }));

  // ---- 12. Room settings: rename it, add a Bot, take one out; all of it survives a reload (QA automation-09)
  await idleRoom(slug);
  const clearName = { eval: `(() => { const input = document.querySelector("[data-testid=room-name-input]"); input.focus(); input.select(); document.execCommand("delete"); return "noop"; })()` };
  const manageView = browse("manage", [
    { goto: `${web}/rooms/${slug}/settings` },
    { waitFor: "[data-testid=room-name-input]:not([disabled])" },
    ...dark,
    { sleep: 700 },
    ...both("12a-room-settings-before-1440"),
    clearName,
    { type: ["[data-testid=room-name-input]", "Launch team"] },
    { press: "Enter" },
    waitUntil("document.querySelector('[data-testid=room-header-name]')?.textContent === 'Launch team' || document.querySelector('[data-testid=room-settings]')?.textContent?.includes('Launch team settings')"),
    { waitFor: "[data-testid=room-member-add]:not([disabled])" },
    { click: "[data-testid=room-member-add]" },
    { waitFor: "[data-testid=room-member-add-option][data-slug=critic]" },
    { sleep: 400 },
    ...both("12b-add-a-bot-1440"),
    { click: "[data-testid=room-member-add-option][data-slug=critic]" },
    { waitFor: "[data-testid=room-member-remove][data-slug=critic]" },
    { click: "[data-testid=room-member-remove][data-slug=editor]" },
    { waitFor: "[data-testid=room-member-remove-confirm]" },
    { sleep: 400 },
    ...both("12c-remove-confirm-1440"),
    { click: "[data-testid=room-member-remove-confirm]" },
    waitUntil("!document.querySelector('[data-testid=room-member-row][data-slug=editor]')"),
    { sleep: 600 },
    // A fresh load: what the page shows now comes from the launcher, not this tab's state.
    { goto: `${web}/rooms/${slug}/settings` },
    { waitFor: "[data-testid=room-settings] [data-testid=room-member-row][data-slug=critic]" },
    { sleep: 700 },
    json("after-reload", "return { name: document.querySelector('[data-testid=room-name-input]')?.value ?? null, members: [...document.querySelectorAll('[data-testid=room-settings] [data-testid=room-member-row]')].map((row) => row.getAttribute('data-slug')), header: document.querySelector('[data-testid=room-header-name]')?.textContent ?? null };"),
    ...both("12d-room-settings-after-1440"),
    { viewport: [390, 844] },
    { goto: `${web}/rooms/${slug}/settings` },
    { waitFor: "[data-testid=room-settings] [data-testid=room-member-row][data-slug=critic]" },
    { sleep: 700 },
    ...both("12e-room-settings-390"),
    ...openRoom(slug),
    ...both("12f-room-after-390"),
  ]);
  const afterReload = manageView.get("after-reload") as { name: string | null; members: Array<string>; header: string | null } | undefined;
  const managed = await view(slug);
  const said = (await lines(slug)).filter((line) => line.kind === "event" && (line.event?.code === "joined" || line.event?.code === "left")).map((line) => line.text);
  check("12: Room settings renames the group chat, and the name survives a reload", afterReload?.name === "Launch team" && managed.name === "Launch team", { afterReload, name: managed.name });
  check("12: Add a Bot and Remove change the members, and they survive a reload", JSON.stringify(afterReload?.members) === JSON.stringify(["chief", "writer", "critic"]) && JSON.stringify(managed.members.map((member) => member.slug)) === JSON.stringify(["chief", "writer", "critic"]) && managed.members.find((member) => member.slug === "critic")?.threadId !== null, { afterReload, members: managed.members });
  check("12: the feed says who joined and who left", said.includes("Critic joined.") && said.includes("Editor left."), said);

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
process.exit(failed > 0 || exitCode !== 0 ? 1 : 0);
