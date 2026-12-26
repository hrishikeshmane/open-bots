#!/usr/bin/env node
// A link to a row in Settings while the launcher is slow to answer, on the BUILT web app
// (`node scripts/ws.mjs build @open-bots/bot-web` first) and a PRIVATE throwaway stack (this
// checkout's launcher, a scratch state dir and HOME, its own ports; no model, no Bot). DevTools'
// Fetch holds every answer of the launcher's for `--hold` ms. A row can be drawn only once its
// answer is there, or be pushed down by what is drawn above it. At 1440 and 390, each link must end
// with its row in view and focused, once everything has answered. By default the rows that wait for
// an answer or sit under one that does; `--rows all` walks every row.
// The page asks the launcher who it is before anything else, and an answer to that counts for 5 s. Each
// width's first link must also end with the page connected. `--hold-for S`: held only for the first S
// seconds of each link, so the hold can be longer than 5 s: the page must then say that OpenBots takes too
// long, and connect and draw the row by itself once it is quicker.
//
//   node scripts/qa/settings-links-e2e.ts [--t3-port 6751 --control-port 6752 --web-port 6753] [--hold 4000] [--hold-for 60] [--rows all|a,b] [--out DIR]
import "../lib/privateHome.mjs";

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { SETTINGS_ROWS } from "../../apps/bot-web/src/features/settings/sections.ts";
import { launchChrome } from "./cdp.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "6751" },
    "control-port": { type: "string", default: "6752" },
    "web-port": { type: "string", default: "6753" },
    hold: { type: "string", default: "4000" },
    "hold-for": { type: "string" },
    rows: { type: "string" },
    out: { type: "string", default: path.join(os.tmpdir(), "settings-links-shots") },
  },
});
const ports = { t3: values["t3-port"]!, control: values["control-port"]!, web: values["web-port"]! };
for (const port of Object.values(ports)) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");
const HOLD_MS = Number(values.hold);
const HOLD_FOR_MS = values["hold-for"] === undefined ? null : Number(values["hold-for"]) * 1_000;
/** Longest a page may take: four held answers one after the other, or, once they are quick, its next try (30 s) and what follows. */
const DRAWN_MS = HOLD_FOR_MS === null ? HOLD_MS * 4 + 10_000 : HOLD_FOR_MS + 50_000;
const out = path.resolve(values.out!);
fs.mkdirSync(out, { recursive: true });

// Rows this stack can't draw: a channel's folds exist once it is connected, and `launcher` stands in while the computer's controls are missing.
const ELSEWHERE = new Set(["slack-messages", "slack-pairing", "telegram-messages", "telegram-pairing", "launcher"]);
const all = SETTINGS_ROWS.filter((entry) => !ELSEWHERE.has(entry.id));
/** Drawn only with an answer of the launcher's (Push and Quiet hours, Sandbox, Tool servers), or under what is (Handoff limits, Diagnostics). */
const WAITING = ["quiet-hours", "check-ins", "push-ntfy", "push-limits", "sandbox", "mcp", "handoff-limits", "diagnostics"];
/** Not shown at a phone's width (its keys, and a width it doesn't have). */
const NOT_ON_A_PHONE = new Set(["chat-width", "dictation-key", "keyboard"]);
const picked = values.rows === "all" ? null : values.rows === undefined ? WAITING : values.rows.split(",");
const rows = all.filter((entry) => picked === null || picked.includes(entry.id));

const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "settings-links-")));
const state = path.join(scratch, "dev");
const home = path.join(scratch, "home");
for (const dir of [state, home]) fs.mkdirSync(dir, { mode: 0o700 });
const env: Record<string, string | undefined> = { ...process.env };
for (const key of Object.keys(env)) if (/^(OPEN_BOTS_|ANTHROPIC_|CLAUDE_CODE_USE_|AWS_)|^(CLAUDE_CONFIG_DIR|CODEX_HOME)$/.test(key) && key !== "OPEN_BOTS_CACHE_DIR") delete env[key];
Object.assign(env, { OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: state, OPEN_BOTS_SERVER_PORT: ports.t3, OPEN_BOTS_CONTROL_PORT: ports.control, OPEN_BOTS_WEB_PORT: ports.web });
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let failed = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failed += 1;
  process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}${ok || detail === undefined ? "" : `: ${JSON.stringify(detail).slice(0, 900)}`}\n`);
};

let chrome: Awaited<ReturnType<typeof launchChrome>> | null = null;
try {
  openbots("start", "--port", ports.t3, "--control-port", ports.control, "--web-port", ports.web);
  const web = `http://127.0.0.1:${ports.web}`;
  chrome = await launchChrome();
  for (const [width, height] of [[1440, 900], [390, 844]] as const) {
    const page = await chrome.newPage({ width, height });
    const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", ports.web))?.[0];
    if (!link) throw new Error("no pairing link");
    await page.goto(link);
    await page.waitFor("[data-testid=app-shell]", { timeout: 60_000 });
    await sleep(1500);
    let held = 0;
    let opened = Date.now();
    page.on((message: { method?: string; params?: { requestId: string } }) => {
      if (message.method !== "Fetch.requestPaused" || !message.params) return;
      const { requestId } = message.params;
      const quick = HOLD_FOR_MS !== null && Date.now() - opened > HOLD_FOR_MS;
      if (!quick) held += 1;
      // A page that went away meanwhile took its request with it.
      setTimeout(() => void page.send("Fetch.continueRequest", { requestId }).catch(() => undefined), quick ? 0 : HOLD_MS);
    });
    await page.send("Fetch.enable", { patterns: [{ urlPattern: `http://127.0.0.1:${ports.control}/v1/*`, requestStage: "Request" }] });
    const wrong: Array<unknown> = [];
    let before = 0;
    let connected = false;
    const unsaid: Array<unknown> = [];
    const here = rows.filter((entry) => width >= 768 || !NOT_ON_A_PHONE.has(entry.id));
    for (const entry of here) {
      before = held;
      await page.goto("about:blank");
      opened = Date.now();
      await page.goto(`${web}/settings?row=${entry.id}#${entry.section}`);
      await page.waitFor("[data-testid=settings]", { timeout: 30_000 });
      // Chrome keeps what is on screen in place when something above it grows; not every browser does.
      await page.evaluate(`(() => { const style = document.createElement("style"); style.textContent = "* { overflow-anchor: none !important; }"; document.head.append(style); return true; })()`);
      // A row that can't take the focus (no tabindex, or inert: no voices in this Chrome) only has to be in view.
      // Drawn (an answer can lead to another question, held as well), every first answer in, and settled.
      if (HOLD_FOR_MS !== null && HOLD_MS > 5_000) {
        const says = await page.waitFor(() => /takes more than 5 seconds each time/.test(document.querySelector("[data-testid=connection-notice]")?.textContent ?? ""), { timeout: HOLD_FOR_MS - 10_000 }).then(() => true, () => false);
        const row = await page.evaluate(`document.getElementById(${JSON.stringify(entry.id)}) !== null`);
        if (!says) unsaid.push({ row: entry.id, drawn: row, notice: await page.evaluate(`document.querySelector("[data-testid=connection-notice]")?.textContent ?? null`) });
        if (entry === here[0]) await page.screenshot(path.join(out, `${width}-slow.png`));
      }
      await page.waitFor(new Function(`return document.getElementById(${JSON.stringify(entry.id)}) !== null;`) as () => boolean, { timeout: DRAWN_MS }).catch(() => undefined);
      const drawnMs = Date.now() - opened;
      // Its three questions, one after the other and each held, take about as long as the row.
      if (entry === here[0]) connected = await page.waitFor(() => document.querySelector("[data-testid=connection-notice]") === null, { timeout: HOLD_FOR_MS === null ? HOLD_MS * 2 + 10_000 : DRAWN_MS }).then(() => true, () => false);
      await sleep((HOLD_FOR_MS === null ? Math.max(0, HOLD_MS - drawnMs) : 0) + 3000);
      const seen = (await page.evaluate(`(() => {
        const row = document.getElementById(${JSON.stringify(entry.id)});
        const scroller = document.querySelector("[data-settings-scroll]");
        if (!row || !scroller) return { drawn: false, section: document.querySelector("[data-testid=settings]")?.getAttribute("data-section") ?? null };
        const at = row.getBoundingClientRect();
        const box = scroller.getBoundingClientRect();
        const shown = Math.min(at.bottom, box.bottom) - Math.max(at.top, box.top);
        return { drawn: true, section: document.querySelector("[data-testid=settings]")?.getAttribute("data-section") ?? null, scrollTop: Math.round(scroller.scrollTop), room: scroller.scrollHeight - scroller.clientHeight, top: Math.round(at.top - box.top), height: Math.round(at.height), view: Math.round(box.height), inView: at.top >= box.top - 1 && shown >= Math.min(at.height, box.height * 0.4) - 1, focused: !row.hasAttribute("tabindex") || row.closest("[inert]") !== null || row.contains(document.activeElement), focus: document.activeElement?.id || document.activeElement?.tagName };
      })()`)) as { drawn: boolean; section: string | null; inView?: boolean; focused?: boolean };
      const ok = seen.drawn && seen.section === entry.section && seen.inView === true && seen.focused === true;
      if (!ok) {
        wrong.push({ row: `${entry.section}#${entry.id}`, drawnMs, held: held - before, ...seen });
        process.stdout.write(`     ${width}: ${JSON.stringify(wrong.at(-1))}\n`);
        await page.screenshot(path.join(out, `${width}-${entry.id}.png`));
      }
    }
    check(`${width}: ${here.length} links each end on their row, the launcher's answers held ${HOLD_MS} ms`, wrong.length === 0 && held > 0, { held, wrong });
    if (HOLD_FOR_MS !== null && HOLD_MS > 5_000) check(`${width}: meanwhile each page says that OpenBots takes too long`, unsaid.length === 0, unsaid);
    check(`${width}: the page connects to the server though the launcher takes ${HOLD_MS} ms to answer${HOLD_FOR_MS === null ? "" : ` for ${HOLD_FOR_MS / 1_000} s`}`, connected);
    await page.close();
  }
} catch (error) {
  check("the run finished", false, String(error));
} finally {
  await chrome?.close();
  try {
    openbots("stop");
  } catch {
    // already stopped
  }
  removeState(scratch);
}
process.stdout.write(`${failed === 0 ? "settings links e2e: all checks passed" : `settings links e2e: ${failed} failed`}\n`);
process.exit(failed === 0 ? 0 : 1);
