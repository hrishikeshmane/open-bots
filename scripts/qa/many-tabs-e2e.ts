#!/usr/bin/env node
// OpenBots open in many tabs of one browser, end to end on a PRIVATE throwaway server (this checkout's
// launcher, a scratch state dir, its own ports) in Chrome against the web app the launcher serves from
// this checkout's build (`node scripts/ws.mjs build @open-bots/bot-web` first).
//
// A browser allows six connections to one HTTP/1.1 server, across all its tabs, and each tab's stream
// of the launcher's changes holds one while it is open: with six tabs open, every other request of
// every tab waited for as long as they stayed open (a Save never ended, a page never read its own
// data). A tab nobody is looking at lets its stream go after a moment (launcherEvents.ts).
//   - T-00 the tabs left behind are hidden (the case this checks: tabs of one window);
//   - T-01 with --tabs tabs open, a request of the tab in view answers within 2 s;
//   - T-02 only the tab in view holds a stream; a tab gone back to opens its own again and answers within 2 s.
// It needs a full Chrome (the headless shell has no tabs: every page is in view): $OPEN_BOTS_CHROME,
// else the newest of Playwright's full Chromium builds that starts here, else an installed Google
// Chrome or Chromium. With none, the run exits 2 (skip).
//
//   node scripts/qa/many-tabs-e2e.ts [--web-port 5683 --t3-port 5681 --control-port 5682] [--tabs 8] [--keep]
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { launchChrome } from "./cdp.mjs";
import { fullChrome } from "./findChrome.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5683" },
    "t3-port": { type: "string", default: "5681" },
    "control-port": { type: "string", default: "5682" },
    tabs: { type: "string", default: "8" },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's; 4773/4779/5174 the shared stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");
const chromePath = fullChrome();
if (chromePath === null) {
  process.stdout.write("SKIP no full Chrome starts here (the headless shell has no tabs: every page is in view): set OPEN_BOTS_CHROME\n");
  process.exit(2);
}
process.env.OPEN_BOTS_CHROME = chromePath;

const TABS = Math.max(7, Number(values.tabs));
const ANSWER_MS = 2_000;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "many-tabs-e2e-state-"));
const env = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]!, OPEN_BOTS_WEB_PORT: values["web-port"]! };
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const say = (text: string) => process.stdout.write(`${text}\n`);
const checks: Array<boolean> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push(ok);
  say(`${ok ? "ok  " : "FAIL"} ${name}${detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** How long the launcher takes to answer this page (a request that needs no token: any answer counts), or null for none in 10 s. */
const ASK = `(async () => { const from = performance.now(); const answered = await Promise.race([fetch("http://127.0.0.1:${values["control-port"]}/v1/health", { cache: "no-store" }).then(() => true, () => false), new Promise((resolve) => setTimeout(() => resolve(false), 10000))]); return answered ? Math.round(performance.now() - from) : null; })()`;

let failed = true;
try {
  openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!);
  const chrome = await launchChrome();
  try {
    const web = `http://127.0.0.1:${values["web-port"]}`;
    const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
    if (!link) throw new Error("no pairing link");
    // Tabs of one window: the newest is in view, the ones before it are hidden, as a person leaves them.
    const first = await chrome.newPage({ tab: true });
    await first.goto(link);
    await first.waitFor("[data-testid=app-shell]", { timeout: 60_000 });
    await sleep(2_000);
    const tabs = [first];
    for (let index = 1; index < TABS; index += 1) {
      const tab = await chrome.newPage({ tab: true });
      await tab.send("Page.bringToFront");
      await tab.goto(`${web}/settings`);
      await tab.waitFor("[data-testid=app-shell]", { timeout: 60_000 });
      tabs.push(tab);
      await sleep(500);
    }
    // The moment a hidden tab keeps its stream for, and a little.
    await sleep(7_000);
    const states = await Promise.all(tabs.map((tab) => tab.evaluate("document.visibilityState")));
    check(`T-00 ${TABS} tabs of one window: only the newest is in view`, states.at(-1) === "visible" && states.slice(0, -1).every((state) => state === "hidden"), states);
    const newest = (await tabs.at(-1)!.evaluate(ASK)) as number | null;
    check(`T-01 a request of the tab in view answers within ${ANSWER_MS / 1000} s`, newest !== null && newest <= ANSWER_MS, { ms: newest });
    const streaming = () => first.openRequests().filter((line: string) => /\/v1\/stream /.test(line)).map((line: string) => Number(/^page (\d+)/.exec(line)?.[1]));
    const before = streaming();
    check("T-02 only the tab in view holds a stream of changes", JSON.stringify(before) === JSON.stringify([TABS]), { tabs: before });
    await first.send("Page.bringToFront");
    await sleep(1_000);
    const again = (await first.evaluate(ASK)) as number | null;
    check(`T-02 a tab gone back to answers within ${ANSWER_MS / 1000} s`, (await first.evaluate("document.visibilityState")) === "visible" && again !== null && again <= ANSWER_MS, { ms: again });
    const after = streaming();
    check("T-02 …and has its stream of changes open again", after.includes(1), { tabs: after });
    failed = checks.some((ok) => !ok);
  } finally {
    await chrome.close();
  }
} catch (error) {
  say(`FAIL ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
} finally {
  try {
    openbots("stop");
  } catch {
    // not running
  }
  if (!values.keep) removeState(scratch);
}
say(JSON.stringify({ checks: checks.length, failed: checks.filter((ok) => !ok).length + (failed && checks.every(Boolean) ? 1 : 0) }));
process.exit(failed ? 1 : 0);
