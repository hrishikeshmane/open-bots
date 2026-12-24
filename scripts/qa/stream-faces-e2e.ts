#!/usr/bin/env node
// Avatars stay alive while a reply streams. A face's player waits for the page to be still
// (bot-ui player.ts whenStill hears every scroll), and a streaming chat scrolls itself to keep at
// its newest line: this checks that the wait stays short. End to end on a PRIVATE throwaway server
// (this checkout's launcher, a scratch state dir, its own ports; the shared :4773 and the user's
// 3773/3774 are never touched) with the fake agent's `/script` replies (no model call; a word per
// --chunk-ms), in headless Chrome (scripts/qa/cdp.mjs) against the PRODUCTION build (`node
// scripts/ws.mjs build @open-bots/bot-web` first) the launcher serves on --web-port. Two Bots:
//
//   1. a Bot's chat opened (a reload) while its reply streams: every face on the page (the chat's,
//      the sidebar's) has its player within HELD_MS of the page showing it; then again after a
//      trip to Settings and back (client-side), and the reply is checked to be still growing;
//   2. the other Bot starts a reply while the first still streams in the open chat: its sidebar
//      face is alive and says it works;
//   2b. a group chat where the second Bot starts answering after the first: each speaker's
//      working face is alive within HELD_MS of coming into view;
//   3. Tasks opened while both work and their previews change: every face in view is alive.
// Each check prints how long the faces took (ms after the page showed them) and the scroll events.
//
//   node scripts/qa/stream-faces-e2e.ts --web-port 6584 --t3-port 6580 --control-port 6581 [--chunk-ms 120] [--keep]
import "../lib/privateHome.mjs";

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { integrityOf } from "../../packages/bot-kit/src/domain/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { launchChrome } from "./cdp.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5371" },
    "t3-port": { type: "string", default: "4971" },
    "control-port": { type: "string", default: "4972" },
    "chunk-ms": { type: "string", default: "120" },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "stream-faces-e2e-"));
const env = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]!, OPEN_BOTS_WEB_PORT: values["web-port"]! };
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const say = (text: string) => process.stdout.write(`${text}\n`);
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const FAKE = { instanceId: "fake", model: "default" };
const BOTS = [
  { slug: "stream-desk", name: "Stream Desk", color: "#2f9e72", shape: "squircle" },
  { slug: "side-desk", name: "Side Desk", color: "#7c6cf2", shape: "kit" },
] as const;
/** A face shown and not alive this long after the page shows it is held back (a player is made in a frame or two). */
const HELD_MS = 300;
/** A word per this many ms: 120 a slow model, 35 the fake agent's own pace (a quick one). */
const CHUNK_MS = Number(values["chunk-ms"]);
if (!Number.isInteger(CHUNK_MS) || CHUNK_MS < 1) throw new Error("--chunk-ms: a whole number of ms");
/** A reply that streams for about 100 s whatever the pace: 40 paragraphs at 120 ms a word, more when quicker. */
const LONG_REPLY = Array.from({ length: Math.ceil((40 * 120) / Math.min(CHUNK_MS, 120)) }, (_, index) => `Paragraph ${index + 1} of the long reply, a few words more so it takes a line or two in the chat.`).join("\n\n");
/** The group chat's first speaker: short, so the second one starts inside the run. */
const SHORT_REPLY = LONG_REPLY.split("\n\n").slice(0, 3).join("\n\n");
/** The group chat's second speaker: within what a room message may be (20,000 characters, both scripts in it). */
const ROOM_REPLY = LONG_REPLY.split("\n\n").slice(0, 80).join("\n\n");

type Page = {
  goto: (url: string) => Promise<unknown>;
  waitFor: (selector: string, options?: { timeout?: number }) => Promise<boolean>;
  evaluate: (expression: string) => Promise<unknown>;
  send: (method: string, params?: Record<string, unknown>) => Promise<unknown>;
  screenshot: (file: string) => Promise<string>;
  close: () => Promise<void>;
};
type Chrome = { newPage: (options: Record<string, unknown>) => Promise<Page>; close: () => void };


let chrome: Chrome | null = null;
let page: Page | null = null;
let running = false;
/** Every face on the page: where it is, and whether its player draws (the stage holds an svg). */
const FACES = `JSON.stringify([...document.querySelectorAll("[data-avatar-shape]")].filter((face) => { const r = face.getBoundingClientRect(); return r.width > 0 && r.bottom > 0 && r.top < innerHeight; }).map((face) => ({ where: face.closest("[data-testid=roster-row]") ? "sidebar" : face.closest("[data-testid=chat-feed]") ? "feed" : face.closest("[data-testid=tasks-page]") ? "tasks" : "page", alive: face.querySelector("[data-avatar-stage] svg") !== null, plays: face.querySelector("[data-avatar-stage]") !== null })))`;
type Face = { where: string; alive: boolean; plays: boolean };
/** Counts every scroll event in the page from now (capture, as whenStill hears them); one listener per page load. */
const SCROLLS = `(window.__scrolls = 0, window.__scrollHooked || (window.__scrollHooked = true, document.addEventListener("scroll", () => (window.__scrolls += 1), true)), 0)`;
/** The characters a feed shows now: how far a streaming reply grew. */
const feedText = (testid: string) => `document.querySelector("[data-testid=${testid}]")?.textContent.length ?? 0`;
/**
 * In the page, every 16 ms: each face that plays (has a stage) and is in view, when it was first
 * seen there and when its player first drew. `lags()` then gives, per face, how long it waited (ms;
 * null: still waiting) and where it is.
 */
const LAG_PROBE = `(() => { const seen = new Map(); const done = []; window.__faceLags = () => [...done, ...seen.values()]; const where = (face) => face.closest("[data-testid=roster-row]") ? "sidebar" : face.closest("[data-testid=room-pending]") ? "room:" + face.closest("[data-testid=room-pending]").getAttribute("data-member") : face.closest("[data-testid=room-feed]") ? "room" : face.closest("[data-testid=chat-feed]") ? "feed" : face.closest("[data-testid=tasks-page]") ? "tasks" : "page"; clearInterval(window.__faceTimer); window.__faceTimer = setInterval(() => { const now = performance.now(); for (const face of document.querySelectorAll("[data-avatar-shape]")) { if (!face.querySelector("[data-avatar-stage]")) continue; const r = face.getBoundingClientRect(); if (r.width === 0 || r.bottom <= 0 || r.top >= innerHeight) continue; const shape = face.getAttribute("data-avatar-shape"); let entry = seen.get(face); if (entry && entry.shape !== shape) { done.push(entry); entry = undefined; } if (!entry) { entry = { at: now, alive: null, where: where(face), shape }; seen.set(face, entry); } if (entry.alive === null && face.querySelector("[data-avatar-stage] svg")) entry.alive = now; } }, 16); return 0; })()`;
const LAGS = `JSON.stringify(window.__faceLags().map((entry) => ({ where: entry.where, ms: entry.alive === null ? null : Math.round(entry.alive - entry.at) })))`;
type Lag = { where: string; ms: number | null };
const worst = (lags: Array<Lag>) => (lags.some((lag) => lag.ms === null) ? null : Math.max(0, ...lags.map((lag) => lag.ms!)));
const lagWords = (lags: Array<Lag>) => lags.map((lag) => `${lag.where}:${lag.ms ?? "never"}`).join(" ");
try {
  openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!);
  running = true;
  const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
  const t3 = (...scopes: Array<string>) => ({ url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token });
  const admin = t3();
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) =>
    client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }),
  );
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);
  const threads: Record<string, string> = {};
  for (const bot of BOTS) {
    const workspaceRoot = path.join(listing.value.root, bot.slug);
    await control.createBotFolder(bot.slug);
    const spec = { specVersion: 1, id: bot.slug, version: "1.0.0", name: bot.name, description: "Stream faces QA.", avatar: { shape: bot.shape, color: bot.color }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa stream faces" } };
    const botJson = `${JSON.stringify(spec, null, 2)}\n`;
    const projectId = await withT3Script(admin, (client) => client.ensureProject({ workspaceRoot, title: spec.name }));
    await withT3Script(admin, (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
    // A group chat's seat copies these.
    await withT3Script(admin, (client) => client.writeFile(workspaceRoot, "AGENTS.md", `# ${bot.name}\n\nStream faces QA.\n`));
    await withT3Script(admin, (client) => client.writeFile(workspaceRoot, "SOUL.md", "Stream faces QA.\n"));
    const threadId = await withT3Script(admin, (client) => client.launchThread({ projectId, title: spec.name, model: FAKE, runtimeMode: "approval-required" }));
    await withT3Script(admin, (client) => client.pinThread(threadId));
    threads[bot.slug] = threadId;
    const state = { ...(botStateJson(adoptBotState({ slug: bot.slug, environmentId, projectId, workspaceRoot, homeThreadId: threadId, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown>), generated: { "bot.json": integrityOf(botJson) } };
    const saved = await control.putBotState(bot.slug, state as never, { create: true });
    if (!saved.ok) throw new Error(`BotState: ${saved.error}`);
  }
  // Some history first, so the open chat has rows to keep at the bottom of.
  for (let turn = 0; turn < 6; turn += 1) {
    await withT3Script(admin, (client) => client.send(threads[BOTS[0].slug]!, `Line ${turn}: say something short.`));
    await sleep(1_500);
  }
  await sleep(1_500);

  chrome = (await launchChrome()) as Chrome;
  const web = `http://127.0.0.1:${values["web-port"]}`;
  const pairing = await chrome.newPage({ width: 1440, height: 900 });
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  await pairing.goto(link);
  await pairing.waitFor("[data-testid=app-shell]", { timeout: 60_000 });
  await sleep(1_000);
  await pairing.close();
  page = await chrome.newPage({ width: 1440, height: 900 });
  await page.goto(`${web}/bots/${BOTS[0].slug}`);
  await page.waitFor(`[data-testid=roster-row][data-slug=${BOTS[1].slug}]`, { timeout: 60_000 });
  await sleep(1_500);

  /** From now until every shown face is alive (or `forMs`): ms until then, the faces at the end, and whether the feed scrolled meanwhile. */
  const watchFaces = async (forMs: number) => {
    await page!.evaluate(SCROLLS);
    const started = Date.now();
    let shownAt: number | null = null;
    let faces: Array<Face> = [];
    while (Date.now() - started < forMs) {
      faces = JSON.parse((await page!.evaluate(FACES)) as string) as Array<Face>;
      const playing = faces.filter((face) => face.plays);
      if (playing.length > 0 && shownAt === null) shownAt = Date.now();
      if (shownAt !== null && playing.every((face) => face.alive)) return { ms: Date.now() - shownAt, faces, scrolls: (await page!.evaluate("window.__scrolls")) as number };
      await sleep(50);
    }
    return { ms: shownAt === null ? null : Date.now() - shownAt, faces, scrolls: (await page!.evaluate("window.__scrolls")) as number };
  };
  const summary = (faces: Array<Face>) => faces.filter((face) => face.plays).map((face) => `${face.where}:${face.alive ? "alive" : "still"}`).join(" ");

  // 1. A reload while the reply streams.
  // A reply long enough to pass the bottom of the view many times: the chat keeps itself at its newest line.
  await withT3Script(admin, (client) => client.send(threads[BOTS[0].slug]!, `/script ${JSON.stringify({ chunkMs: CHUNK_MS, steps: [{ say: LONG_REPLY }] })}`));
  await sleep(2_500);
  await page.goto(`${web}/bots/${BOTS[0].slug}`);
  await page.waitFor("[data-testid=chat-feed]", { timeout: 60_000 });
  const opened = await watchFaces(6_000);
  check(`1. opened mid-reply: every face alive within ${HELD_MS} ms (took ${opened.ms ?? "never"} ms; the page scrolled ${opened.scrolls} times; ${summary(opened.faces)})`, opened.ms !== null && opened.ms <= HELD_MS, opened.faces);

  // How the open chat keeps up with the stream: the scroll events it makes in 3 s (any counts for whenStill).
  await page.evaluate(SCROLLS);
  const grewFrom = (await page.evaluate(feedText("chat-feed"))) as number;
  await sleep(3_000);
  const streamScrolls = (await page.evaluate("window.__scrolls")) as number;
  const grew = ((await page.evaluate(feedText("chat-feed"))) as number) - grewFrom;
  const streaming = (await page.evaluate(`document.querySelector("[data-testid=roster-row][data-slug=${BOTS[0].slug}]")?.getAttribute("data-status")`)) as string | null;
  say(`     the open chat made ${streamScrolls} scroll events in 3 s while its reply grew ${grew} characters (its row: ${streaming})`);
  check("1. the reply still streams while the faces are counted (else nothing above was measured mid-reply)", streaming === "working" && grew > 0, { streaming, grew });
  // A face that mounts while the chat keeps up: the page's own Bot face, unmounted and drawn again
  // by a trip to Settings and back (client-side), mid-stream.
  await page.evaluate(`(history.pushState({}, "", "/settings"), window.dispatchEvent(new PopStateEvent("popstate")), 0)`);
  await sleep(600);
  await page.evaluate(`(history.pushState({}, "", "/bots/${BOTS[0].slug}"), window.dispatchEvent(new PopStateEvent("popstate")), 0)`);
  const remounted = await watchFaces(4_000);
  check(`1. back in the chat mid-reply: every face alive within ${HELD_MS} ms (took ${remounted.ms ?? "never"} ms; the page scrolled ${remounted.scrolls} times; ${summary(remounted.faces)})`, remounted.ms !== null && remounted.ms <= HELD_MS, remounted.faces);

  // 2. The other Bot starts while the first still streams in the open chat.
  await withT3Script(admin, (client) => client.send(threads[BOTS[1].slug]!, `/script ${JSON.stringify({ chunkMs: CHUNK_MS, steps: [{ say: LONG_REPLY }] })}`));
  let side = null as { status: string | null; alive: boolean } | null;
  const sideStarted = Date.now();
  for (; Date.now() - sideStarted < 20_000; await sleep(100)) {
    side = (await page.evaluate(`(() => { const row = document.querySelector("[data-testid=roster-row][data-slug=${BOTS[1].slug}]"); return row && { status: row.getAttribute("data-status"), alive: row.querySelector("[data-avatar-stage] svg") !== null }; })()`)) as typeof side;
    if (side?.status === "working") break;
  }
  const sideWorking = Date.now();
  for (; Date.now() - sideWorking < 2_000 && side && !side.alive; await sleep(50)) side = (await page.evaluate(`(() => { const row = document.querySelector("[data-testid=roster-row][data-slug=${BOTS[1].slug}]"); return row && { status: row.getAttribute("data-status"), alive: row.querySelector("[data-avatar-stage] svg") !== null }; })()`)) as typeof side;
  check(`2. the other Bot's sidebar face works and is alive while the open chat streams (${Date.now() - sideWorking} ms after it said working)`, side?.status === "working" && side.alive === true, side);

  // 2b. A group chat: the second Bot starts answering while the first still streams; its row's face.
  const room = await control.rooms.create({ name: "Stream room", purpose: "Stream faces QA", bots: BOTS.map((bot) => bot.slug), lead: BOTS[0].slug });
  if (!room.ok) throw new Error(`group chat: ${room.error}`);
  await page.goto(`${web}/rooms/${room.value.slug}`);
  await page.waitFor("[data-testid=room-feed]", { timeout: 60_000 });
  await sleep(1_500);
  await page.evaluate(LAG_PROBE);
  await page.evaluate(SCROLLS);
  const first = `/script ${JSON.stringify({ chunkMs: CHUNK_MS, steps: [{ say: SHORT_REPLY }] })}`;
  const second = `/script ${JSON.stringify({ chunkMs: CHUNK_MS, steps: [{ say: ROOM_REPLY }] })}`;
  const posted = await control.rooms.post(room.value.slug, { id: `rm_${Date.now().toString(32).toUpperCase().padStart(10, "0").replace(/[ILOU]/g, "0")}${"1".padStart(16, "0")}`, text: `@StreamDesk @SideDesk both of you, please.\n[@StreamDesk] ${first}\n[@SideDesk] ${second}` });
  if (!posted.ok) throw new Error(`group chat post: ${posted.error}`);
  // Until both speakers' working faces have come into view (the second's after the first one's reply lands).
  const roomStarted = Date.now();
  const workingSeen: Array<string> = [];
  for (; Date.now() - roomStarted < 90_000; await sleep(250)) {
    const seen = JSON.parse((await page.evaluate(LAGS)) as string) as Array<Lag>;
    const now = await control.rooms.get(room.value.slug);
    if (now.ok) workingSeen.push(`${Date.now() - roomStarted}:${(now.value as { working?: { slug?: string } | null }).working?.slug ?? "-"}`);
    if (BOTS.every((bot) => seen.some((lag) => lag.where === `room:${bot.slug}`))) break;
  }
  await sleep(1_000);
  const roomSeconds = Math.round((Date.now() - roomStarted) / 1000);
  const roomLags = JSON.parse((await page.evaluate(LAGS)) as string) as Array<Lag>;
  const roomScrolls = (await page.evaluate("window.__scrolls")) as number;
  const roomRows = roomLags.filter((lag) => lag.where.startsWith("room"));
  // Both speakers' working faces came into view in turn: the second one's while the room keeps itself at its newest line.
  const speakers = BOTS.every((bot) => roomRows.some((lag) => lag.where === `room:${bot.slug}`));
  say(`     the group chat made ${roomScrolls} scroll events in ${roomSeconds} s`);
  check(`2b. a group chat while two Bots answer: each speaker's face is alive within ${HELD_MS} ms of coming into view (worst ${worst(roomRows) ?? "never"} ms; ${lagWords(roomLags)})`, speakers && worst(roomRows) !== null && worst(roomRows)! <= HELD_MS, { roomLags, working: workingSeen.filter((entry, index) => index === 0 || entry.split(":")[1] !== workingSeen[index - 1]!.split(":")[1]), unknown: posted.value.unknown, log: ((await control.rooms.log(room.value.slug)) as { ok: boolean; value?: ReadonlyArray<Record<string, unknown>> }).value?.map((line) => ({ kind: line.kind, from: line.from ?? line.member ?? line.slug, text: String(line.text ?? "").slice(0, 60) })) });

  // 3. Tasks while both work.
  await page.goto(`${web}/tasks`);
  await page.waitFor("[data-testid=tasks-page]", { timeout: 60_000 });
  const tasks = await watchFaces(6_000);
  check(`3. Tasks while both work: every face alive within ${HELD_MS} ms (took ${tasks.ms ?? "never"} ms; ${summary(tasks.faces)})`, tasks.ms !== null && tasks.ms <= HELD_MS, tasks.faces);
} catch (error) {
  check("the run", false, String((error as Error)?.stack ?? error));
} finally {
  chrome?.close();
  if (running) {
    try {
      openbots("stop");
    } catch {
      // already stopped
    }
  }
  if (!values.keep) removeState(scratch);
}
const failed = checks.filter((entry) => !entry.ok).length;
say(failed === 0 ? `stream-faces: all ${checks.length} checks passed` : `stream-faces: ${failed} of ${checks.length} failed`);
process.exit(failed === 0 ? 0 : 1);
