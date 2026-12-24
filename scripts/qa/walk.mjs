#!/usr/bin/env node
// Exploratory QA on a private stack: runs a browser.mjs steps file after pairing, so one command
// goes from nothing to a signed-in page. Every browser.mjs run is a fresh profile, so a flow that
// needs the session keeps all its steps in one file.
//
//   node scripts/qa/walk.mjs steps.json [--width 390 --height 844] [--dark] [--fine-pointer] [--record-requests]
//
// In the steps, {"goto": "$PAIR"} becomes a fresh one-time pairing link for $OPEN_BOTS_WEB_PORT
// (never printed), and "$WEB" at the start of any other goto becomes http://127.0.0.1:<that port>.
// The stack is the one the environment names (OPEN_BOTS_DEV_DIR, OPEN_BOTS_SERVER_PORT,
// OPEN_BOTS_CONTROL_PORT, OPEN_BOTS_WEB_PORT). Prints browser.mjs's JSON report.
import "../lib/privateHome.mjs";

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { assertPort, pairingLink, repo } from "./roster-lib.mjs";
import { removeState } from "./removeState.mjs";
import { devRoot } from "../lib/ownHome.mjs";

// The stack that is already up: the dev root's, unless one is named.
process.env.OPEN_BOTS_DEV_DIR ||= devRoot();

const [file, ...flags] = process.argv.slice(2);
if (!file) {
  process.stderr.write("usage: node scripts/qa/walk.mjs steps.json [browser.mjs flags]\n");
  process.exit(2);
}
const webPort = process.env.OPEN_BOTS_WEB_PORT ?? "5174";
assertPort(webPort);
const web = `http://127.0.0.1:${webPort}`;
const steps = JSON.parse(fs.readFileSync(file, "utf8")).map((step) => {
  if (typeof step.goto !== "string") return step;
  if (step.goto === "$PAIR") return { ...step, goto: pairingLink(webPort) };
  return step.goto.startsWith("$WEB") ? { ...step, goto: web + step.goto.slice(4) } : step;
});

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "walk-qa-"));
fs.chmodSync(dir, 0o700);
const resolved = path.join(dir, "steps.json");
fs.writeFileSync(resolved, JSON.stringify(steps), { mode: 0o600 });
try {
  const result = spawnSync(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--steps", resolved, "--timeout", "30000", ...flags], { encoding: "utf8", maxBuffer: 1 << 26 });
  process.stdout.write(result.stdout ?? "");
  // The pairing link is a secret: a failure's text may quote the step that held it.
  process.stderr.write((result.stderr ?? "").replace(/#token=\S+/g, "#token=…"));
  process.exitCode = result.status ?? 1;
} finally {
  removeState(dir);
}
