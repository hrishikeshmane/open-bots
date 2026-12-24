#!/usr/bin/env node
// How long bot-web takes to show a page with many Bots (QA-042): in one paired headless session,
// per run, a full load of /bots/new/blank (until the form) and of a Bot's chat (until the
// composer), then the same two reached from "/" inside the app. Each reports `ms` (the element is
// there), `settledMs` (the main thread has had no long task for a second since) and the long
// tasks in between. Seed the scale first (scripts/qa/bots-scale.ts).
//
//   OPEN_BOTS_CONTROL_PORT=4789 node scripts/qa/bots-perf.mjs --slug scale-01 [--web-port 5176] [--runs 3]
import "../lib/privateHome.mjs";

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { parseArgs } from "node:util";

import { assertPort, pairingLink, repo } from "./roster-lib.mjs";
import { removeState } from "./removeState.mjs";
import { devRoot } from "../lib/ownHome.mjs";

// The stack that is already up: the dev root's, unless one is named.
process.env.OPEN_BOTS_DEV_DIR ||= devRoot();

const { values } = parseArgs({
  options: {
    slug: { type: "string" },
    "web-port": { type: "string", default: process.env.OPEN_BOTS_WEB_PORT ?? "5175" },
    runs: { type: "string", default: "3" },
  },
});
if (!values.slug) throw new Error("--slug is required (a Bot to open)");
assertPort(values["web-port"]);
const web = `http://127.0.0.1:${values["web-port"]}`;

/** Resolves (JSON) once `selector` is in the page: ms since navigation start (or since the in-app navigation), long tasks meanwhile. */
const measure = (selector, inAppPath = null) => `new Promise((resolve) => {
  const tasks = [];
  let observer = null;
  try {
    observer = new PerformanceObserver((list) => tasks.push(...list.getEntries()));
    observer.observe({ type: "longtask", buffered: ${inAppPath === null} });
  } catch {}
  const begin = ${inAppPath === null ? "0" : "performance.now()"};
  ${inAppPath === null ? "" : `history.pushState({}, "", ${JSON.stringify(inAppPath)}); dispatchEvent(new PopStateEvent("popstate", { state: history.state }));`}
  // Then until the main thread is quiet: no long task for a second (or 60 s).
  const settle = (shownAt) => {
    const lastEnd = tasks.reduce((latest, task) => Math.max(latest, task.startTime + task.duration), 0);
    const now = performance.now();
    if (now - Math.max(lastEnd, shownAt + begin) < 1000 && now - begin < 60000) return setTimeout(() => settle(shownAt), 100);
    observer?.disconnect();
    const counted = tasks.filter((task) => task.startTime + task.duration >= begin);
    resolve(JSON.stringify({
      ms: Math.round(shownAt),
      settledMs: Math.round(Math.max(lastEnd - begin, shownAt)),
      longTasks: counted.length,
      longTaskMs: Math.round(counted.reduce((sum, task) => sum + task.duration, 0)),
    }));
  };
  const tick = () => {
    if (document.querySelector(${JSON.stringify(selector)})) return settle(performance.now() - begin);
    if (performance.now() - begin > 85000) return resolve(JSON.stringify({ timeout: true }));
    setTimeout(tick, 20);
  };
  tick();
})`;

const FORM = "[data-testid=new-bot-form]";
const COMPOSER = "[data-testid=composer-input]";
const steps = [{ viewport: [1440, 900] }, { goto: pairingLink(values["web-port"]) }, { waitFor: "[data-testid=app-shell]" }, { sleep: 3000 }];
const labels = [];
for (let run = 0; run < Number(values.runs); run += 1) {
  steps.push({ goto: `${web}/bots/new/blank` }, { eval: measure(FORM) });
  labels.push("load /bots/new/blank");
  steps.push({ goto: `${web}/bots/${values.slug}` }, { eval: measure(COMPOSER) });
  labels.push("load chat");
  steps.push({ goto: `${web}/` }, { waitFor: "[data-testid=app-shell]" }, { sleep: 3000 }, { eval: measure(FORM, "/bots/new/blank") });
  labels.push("/ → /bots/new/blank");
  steps.push({ goto: `${web}/` }, { waitFor: "[data-testid=app-shell]" }, { sleep: 3000 }, { eval: measure(COMPOSER, `/bots/${values.slug}`) });
  labels.push("/ → chat");
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bots-perf-"));
fs.chmodSync(dir, 0o700);
const file = path.join(dir, "steps.json");
fs.writeFileSync(file, JSON.stringify(steps), { mode: 0o600 });
let report;
try {
  const result = spawnSync(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--steps", file, "--timeout", "90000"], { encoding: "utf8", maxBuffer: 1 << 24 });
  report = JSON.parse(result.stdout || "{}");
} finally {
  removeState(dir);
}
const results = (report.evals ?? []).map((value, index) => ({ what: labels[index], ...JSON.parse(String(value ?? "{}")) }));
process.stdout.write(`${JSON.stringify({ results, pageErrors: (report.pageErrors ?? []).length }, null, 1)}\n`);
