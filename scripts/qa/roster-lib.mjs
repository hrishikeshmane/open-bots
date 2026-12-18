// Shared by roster-screens.mjs, roster-measure.mjs, roster-e2e.mjs and roster-bots.ts: a one-time
// pairing link from the isolated launcher, scripts/qa/browser.mjs runs (steps in a 0600 temp file,
// deleted after), and the mockup's sections, pins and tags for the Bots roster-bots.ts made
// (roster-e2e's private stack stores them with `roster-bots.ts --placed`; placementExpression
// needs Vite's dev server, which serves /src modules).
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { makePairing } from "./pairing.mjs";
import { removeState } from "./removeState.mjs";

export const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export function assertPort(port) {
  if (["3773", "3774"].includes(String(port))) throw new Error("ports 3773/3774 belong to the user's live T3");
}

const pairings = new Map();

/**
 * A one-time bot-web pairing link for `webPort` (never written anywhere but a 0600 temp file).
 * Bearer only (`pair --no-origins`) when that bot-web is already allowed; an origin it had to
 * add is forgotten on exit (scripts/qa/pairing.mjs).
 */
export function pairingLink(webPort) {
  assertPort(webPort);
  if (!pairings.has(String(webPort))) pairings.set(String(webPort), makePairing({ webPort }));
  const output = pairings.get(String(webPort)).link();
  const link = /open: (\S+)/.exec(output)?.[1];
  if (!link) throw new Error("no pairing link from openbots pair");
  return link;
}

/** Runs browser.mjs over `steps`; returns its report. */
export function browser(steps, extra = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "roster-qa-"));
  fs.chmodSync(dir, 0o700);
  const file = path.join(dir, "steps.json");
  fs.writeFileSync(file, JSON.stringify(steps), { mode: 0o600 });
  try {
    const result = spawnSync(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--steps", file, "--timeout", "30000", ...extra], { encoding: "utf8", maxBuffer: 1 << 24 });
    return JSON.parse(result.stdout || "{}");
  } finally {
    removeState(dir);
  }
}

export function loadManifest(file) {
  const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
  const slug = (name) => manifest.bots.find((bot) => bot.slug.endsWith(name))?.slug ?? name;
  return { manifest, slug };
}

/** The mockup's sections, pins and tags (BotState, see placementExpression) and local roster prefs. */
export function mockupLayout(slug) {
  const placements = {
    [slug("chief-of-staff")]: { section: "Daily", pinned: true, hidden: false, label: "Primary" },
    [slug("inbox-triage")]: { section: "Daily", pinned: true, hidden: false, label: null },
    [slug("expense-manager")]: { section: "Daily", pinned: true, hidden: false, label: null },
    [slug("talent-scout")]: { section: "Projects", pinned: false, hidden: false, label: "SF infra role" },
    [slug("latency-watch")]: { section: "Projects", pinned: false, hidden: false, label: null },
    [slug("travel-planner")]: { section: "Personal", pinned: false, hidden: false, label: "Kyoto, Nov" },
    [slug("apartment-hunter")]: { section: "Personal", pinned: false, hidden: false, label: null },
    [slug("meal-planner")]: { section: "Personal", pinned: false, hidden: false, label: "Meal prepping" },
  };
  const prefs = {
    version: 1,
    welcome: { seenAt: "2026-10-14T07:00:00.000Z" },
    roster: { sectionOrder: ["Daily", "Projects", "Personal"], pinOrder: [slug("chief-of-staff"), slug("inbox-triage"), slug("expense-manager")] },
  };
  return { placements, prefs };
}

/** A browser expression that stores the local roster prefs and a theme for this origin. */
export function seedExpression(layout, theme) {
  return (
    `(() => { localStorage.setItem("openbots.prefs.v1", ${JSON.stringify(JSON.stringify(layout.prefs))}); ` +
    `localStorage.setItem("openbots:theme", ${JSON.stringify(theme)}); return "seeded"; })()`
  );
}

/**
 * A browser expression (after pairing, on a page that shows the roster) that writes the layout's
 * placements as BotState through the app's own ~/lib/bots `updateBotState` (Vite serves the module).
 * Resolves to "placed" or the first error.
 */
export function placementExpression(layout) {
  return (
    `(async () => { const bots = await import("/src/lib/bots/index.ts"); const entries = ${JSON.stringify(Object.entries(layout.placements))};` +
    ` const end = Date.now() + 20000; while (Date.now() < end && !entries.every(([slug]) => bots.lastBotRecord(slug))) await new Promise((r) => setTimeout(r, 200));` +
    ` for (const [slug, p] of entries) { const result = await bots.updateBotState(slug, { section: p.section, pinned: p.pinned, hidden: p.hidden, tag: p.label });` +
    ` if (!result.ok) return slug + ": " + result.error; } return "placed"; })()`
  );
}

export const themeExpression = (name) => `(() => { localStorage.setItem("openbots:theme", ${JSON.stringify(name)}); return ${JSON.stringify(name)}; })()`;
