#!/usr/bin/env node
// A chat read other ways than on screen: printed, in forced colours, copied. On a
// PRIVATE throwaway stack (this checkout's launcher, a scratch state dir, its own ports; the shared
// :4773 is never touched) with the fake provider, the launcher serving THIS checkout's build of
// bot-web, in headless Chrome at 1440x900, dark (the theme whose ink would vanish on paper):
//
//   1. a Bot's chat of TURNS exchanges, longer than its window (most rows far from the view are empty);
//   2. print: under print media every row has its content (no empty row, no spacer), the sidebar
//      and the composer are left out, nothing clips the feed, and the text is the page's dark ink;
//      Page.printToPDF gives more than one page (`print.pdf`, its pages as PNGs with pdftoppm if
//      this host has it);
//   3. forced colours: your bubble and the Bot's both have a painted edge (`forced-colors.png`);
//   4. copy: a selection from one message into the next copies as "You: …" / "<Bot>: …";
//   5. after printing, the feed is windowed again.
//
// No model call. Build first (`node scripts/ws.mjs build @open-bots/bot-web`), then:
//
//   node scripts/qa/reading-e2e.ts [--web-port 5071 --t3-port 4671 --control-port 4672] [--out DIR] [--turns 40] [--keep]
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
    "web-port": { type: "string", default: "5071" },
    "t3-port": { type: "string", default: "4671" },
    "control-port": { type: "string", default: "4672" },
    out: { type: "string", default: path.join(os.tmpdir(), "reading-e2e") },
    turns: { type: "string", default: "40" },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared dev stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "reading-state-"));
const env = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]! };
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail).slice(0, 800)}`}`);
};
const FAKE = { instanceId: "fake", model: "default" };
const TURNS = Number(values.turns);
const NAME = "Scout";

let exitCode = 0;
let chrome: { newPage: (options: object) => Promise<Page>; close: () => void } | null = null;
interface Page {
  send: (method: string, params?: object) => Promise<Record<string, unknown>>;
  evaluate: (expression: string) => Promise<unknown>;
  waitFor: (selector: string, options?: { timeout?: number }) => Promise<unknown>;
  goto: (url: string) => Promise<unknown>;
  screenshot: (file: string, options?: { fullPage?: boolean }) => Promise<unknown>;
  consoleErrors: Array<string>;
}
try {
  openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!);
  const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
  const t3 = (...scopes: Array<string>) => ({ url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token });
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) =>
    client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }),
  );
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);

  // A Bot as the create flow makes one (as sheet-close-e2e does), and a chat of TURNS exchanges.
  const slug = "scout";
  const workspaceRoot = path.join(listing.value.root, slug);
  await control.createBotFolder(slug);
  const spec = { specVersion: 1, id: slug, version: "1.0.0", name: NAME, description: "A Bot to read.", avatar: { shape: "squircle", color: "#0f9d8a" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa reading" } };
  const botJson = `${JSON.stringify(spec, null, 2)}\n`;
  const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot, title: NAME }));
  await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
  const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: NAME, model: FAKE, runtimeMode: "approval-required" }));
  await withT3Script(t3(), (client) => client.pinThread(threadId));
  const adopted = botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot, homeThreadId: threadId, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown>;
  const saved = await control.putBotState(slug, { ...adopted, generated: { "bot.json": integrityOf(botJson) } } as never, { create: true });
  if (!saved.ok) throw new Error(`BotState: ${saved.error}`);
  for (let turn = 1; turn <= TURNS; turn += 1) {
    const reply = { steps: [{ say: `Reply ${turn}: noted, and filed under week ${turn}.` }] };
    await withT3Script(t3(), (client) => client.send(threadId, `/script ${JSON.stringify(reply)}`));
    for (const started = Date.now(); ; ) {
      const view = await withT3Script(t3(), (client) => client.thread(threadId));
      if (!view.running && view.messages.some((message) => message.role === "assistant" && message.text.includes(`Reply ${turn}:`))) break;
      if (Date.now() - started > 120_000) throw new Error(`the fake agent's reply ${turn} never finished`);
      await sleep(250);
    }
  }
  say(`seeded ${TURNS} exchanges`);

  const out = path.resolve(values.out!);
  fs.mkdirSync(out, { recursive: true });
  chrome = await launchChrome();
  const page = await chrome!.newPage({ width: 1440, height: 900, dark: true });
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  await page.goto(link);
  await page.waitFor("[data-testid=app-shell]", { timeout: 30_000 });
  await page.goto(`http://127.0.0.1:${values["web-port"]}/bots/${slug}`);
  await page.waitFor(`[data-testid=assistant-message]`, { timeout: 30_000 });
  for (const started = Date.now(); Date.now() - started < 20_000; await sleep(300)) {
    if (await page.evaluate(`document.querySelector("[data-testid=chat-feed]")?.textContent.includes("Reply ${TURNS}:")`)) break;
  }
  await sleep(1_500);

  /** What the feed draws: rows, the empty ones, spacers, and the text it holds. */
  const feedState = `JSON.stringify((() => {
    const feed = document.querySelector("[data-testid=chat-feed]");
    const shown = (el) => el !== null && getComputedStyle(el).display !== "none" && el.getClientRects().length > 0;
    return {
      rows: feed.querySelectorAll("[data-row-key]").length,
      empty: feed.querySelectorAll("[data-row-empty]").length,
      spacers: feed.querySelectorAll("[data-feed-spacer]").length,
      first: feed.textContent.includes("Reply 1: noted"),
      top: Math.round(feed.scrollTop),
      seen: [...feed.querySelectorAll("[data-row-key]:not([data-row-empty])")].find((row) => row.getBoundingClientRect().bottom > feed.getBoundingClientRect().top + 40)?.dataset.rowKey ?? null,
      last: feed.textContent.includes("Reply ${TURNS}:"),
      sidebar: shown(document.querySelector("[data-testid=app-shell] > aside")),
      composer: shown(document.querySelector("[data-testid=composer-input]")),
      overflow: getComputedStyle(feed).overflowY,
      feedHeight: Math.round(feed.getBoundingClientRect().height),
      contentHeight: Math.round(feed.scrollHeight),
      ink: getComputedStyle(feed.querySelector("[data-testid=assistant-message] [data-message-target]")).color,
    };
  })())`;
  const read = async () => JSON.parse((await page.evaluate(feedState)) as string) as Record<string, number | boolean | string>;

  const before = await read();
  check(`1: the chat is longer than its window (${before.empty} of ${before.rows} rows empty, ${before.spacers} spacers)`, (before.empty as number) + (before.spacers as number) > 0, before);

  // 2. print. Emulated print media, then the PDF Chrome makes from it.
  await page.send("Emulation.setEmulatedMedia", { media: "print", features: [{ name: "prefers-color-scheme", value: "dark" }] });
  await sleep(800);
  const printing = await read();
  check("2: printing, every row has its content (no empty row, no spacer), first and last", printing.empty === 0 && printing.spacers === 0 && printing.first === true && printing.last === true, printing);
  check("2: printing, the sidebar and the composer are left out", printing.sidebar === false && printing.composer === false, printing);
  check("2: printing, nothing clips the feed (it is as tall as its rows)", printing.overflow === "visible" && (printing.feedHeight as number) >= (printing.contentHeight as number) - 2, printing);
  check("2: printing, the text is dark ink (a dark theme's light text would vanish on paper)", /^rgb\((\d+), \1, \1\)$/.test(String(printing.ink)) && Number(/\d+/.exec(String(printing.ink))![0]) < 60, printing.ink);
  const pdf = (await page.send("Page.printToPDF", { printBackground: false, preferCSSPageSize: true })) as { data: string };
  const bytes = Buffer.from(pdf.data, "base64");
  fs.writeFileSync(path.join(out, "print.pdf"), bytes);
  const pages = (bytes.toString("latin1").match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length;
  check(`2: the PDF has the whole chat on ${pages} pages`, pages > 1, pages);
  try {
    execFileSync("pdftoppm", ["-png", "-r", "50", "-f", "1", "-l", "2", path.join(out, "print.pdf"), path.join(out, "print-page")], { stdio: "ignore" });
  } catch {
    say("info pdftoppm not found: print.pdf only");
  }
  await page.send("Emulation.setEmulatedMedia", { media: "", features: [{ name: "prefers-color-scheme", value: "dark" }] });
  await sleep(1_500);

  // 5 (now, before scrolling moves anything): the window comes back after printing.
  const after = await read();
  check(`5: after printing the feed is windowed again (${after.empty} empty rows, ${after.spacers} spacers)`, (after.empty as number) + (after.spacers as number) > 0 && after.sidebar === true && after.composer === true, after);
  check("5: after printing the reader is where they were (the same row at the top, the same scroll)", after.seen === before.seen && Math.abs((after.top as number) - (before.top as number)) <= 2 && after.rows === before.rows, { before: { top: before.top, seen: before.seen, rows: before.rows }, after: { top: after.top, seen: after.seen, rows: after.rows } });

  // 3. forced colours.
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "forced-colors", value: "active" }, { name: "prefers-color-scheme", value: "dark" }] });
  await sleep(500);
  const edges = JSON.parse((await page.evaluate(`JSON.stringify([...document.querySelectorAll("[data-testid=chat-feed] [data-message-target]")].slice(-2).map((el) => { const s = getComputedStyle(el); return { row: el.closest("[data-row]")?.dataset.row, outline: s.outlineStyle + " " + s.outlineWidth, forced: matchMedia("(forced-colors: active)").matches }; }))`)) as string) as Array<{ row: string; outline: string; forced: boolean }>;
  check("3: forced colours, your bubble and the Bot's both have a painted edge", edges.length === 2 && edges.every((edge) => edge.forced && edge.outline === "solid 1px") && new Set(edges.map((edge) => edge.row)).size === 2, edges);
  await page.screenshot(path.join(out, "forced-colors.png"));
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });

  // 4. copy: from your last message into the reply under it.
  const copied = (await page.evaluate(`(() => {
    const bubbles = [...document.querySelectorAll("[data-testid=chat-feed] [data-message-target]")].slice(-2);
    const text = (el) => { const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.textContent.trim().length > 4) return n; return null; };
    const [a, b] = bubbles.map(text);
    const range = document.createRange();
    range.setStart(a, 0);
    range.setEnd(b, b.textContent.indexOf(":") + 1);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    // The copy event a browser sends, at the selection's start (headless Chrome's execCommand sends none without a gesture).
    const data = new DataTransfer();
    a.parentElement.dispatchEvent(new ClipboardEvent("copy", { bubbles: true, cancelable: true, clipboardData: data }));
    selection.removeAllRanges();
    return data.getData("text/plain") || null;
  })()`)) as string | null;
  check(`4: a copy from your message into the reply says who said each`, typeof copied === "string" && /^You: [\s\S]+\n\nScout: Reply \d+:$/.test(copied), copied);
  check("no page errors", page.consoleErrors.length === 0, page.consoleErrors.slice(0, 5));
  say(`files in ${out}`);
} catch (error) {
  exitCode = 1;
  check("the run", false, String((error as Error)?.stack ?? error));
} finally {
  try {
    chrome?.close();
  } catch {
    // already closed
  }
  try {
    openbots("stop");
  } catch {
    // already stopped
  }
  if (!values.keep) removeState(scratch);
  else say(`state kept in ${scratch}`);
}
const failed = checks.filter((entry) => !entry.ok).length;
say(JSON.stringify({ checks: checks.length, failed }));
process.exit(failed > 0 || exitCode !== 0 ? 1 : 0);
