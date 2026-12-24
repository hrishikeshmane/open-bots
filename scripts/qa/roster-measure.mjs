#!/usr/bin/env node
// What the roster costs on the wire (F1 review): with "/" open (no chat), after the roster has
// settled, one Bot nobody is looking at replies; for the next 30 s count the WebSocket bytes and
// frames received and the T3 subscribeThread requests opened, interrupted and still open.
//
//   node scripts/qa/roster-bots.ts --out <scratch>/manifest.json                     (first)
//   node scripts/qa/roster-measure.mjs --manifest <scratch>/manifest.json [--bot inbox-triage] [--web-port 5175]
import "../lib/privateHome.mjs";

import { parseArgs } from "node:util";

import { assertPort, browser, loadManifest, mockupLayout, pairingLink, placementExpression, seedExpression } from "./roster-lib.mjs";
import { devRoot } from "../lib/ownHome.mjs";

// The stack that is already up: the dev root's, unless one is named.
process.env.OPEN_BOTS_DEV_DIR ||= devRoot();

const { values } = parseArgs({
  options: {
    manifest: { type: "string" },
    bot: { type: "string", default: "inbox-triage" },
    "web-port": { type: "string", default: process.env.OPEN_BOTS_WEB_PORT ?? "5175" },
    seconds: { type: "string", default: "30" },
  },
});
if (!values.manifest) throw new Error("--manifest is required");
assertPort(values["web-port"]);
const { slug } = loadManifest(values.manifest);
const web = `http://127.0.0.1:${values["web-port"]}`;
const layout = mockupLayout(slug);
const target = slug(values.bot);

const reply = `(async () => {
  const { t3 } = await import("/src/connection/client.ts");
  const { runCommand } = await import("/src/lib/commands.ts");
  const { lastBotRecord } = await import("/src/lib/bots/index.ts");
  const known = lastBotRecord(${JSON.stringify(target)});
  if (!known?.record.homeThread) return "no home thread";
  const result = await runCommand(t3.thread.send, { environmentId: known.environmentId, threadId: known.record.homeThread.id, text: "Status?" });
  return result.ok ? "sent" : result.error;
})()`;
const line = `document.querySelector('[data-testid=roster-row][data-slug="${target}"] [data-testid=roster-status-line]')?.textContent ?? null`;

const report = browser([
  { viewport: [1440, 900] },
  { goto: `${web}/` },
  { eval: seedExpression(layout, "light") },
  { goto: pairingLink(values["web-port"]) },
  { waitFor: "[data-testid=roster-row]" },
  { eval: placementExpression(layout) },
  { goto: `${web}/` },
  { waitFor: "[data-testid=roster-row]" },
  { sleep: 10_000 },
  { wsStats: "read" },
  { wsStats: "reset" },
  { eval: reply },
  { sleep: Number(values.seconds) * 1000 },
  { wsStats: "read" },
  { eval: line },
]);
const [settled, sent, after, statusLine] = (report.evals ?? []).slice(-4);
process.stdout.write(
  `${JSON.stringify({ error: report.error ?? null, settledBeforeReply: JSON.parse(settled ?? "{}").wsStats, reply: sent, during: JSON.parse(after ?? "{}").wsStats, statusLineAfter: statusLine }, null, 2)}\n`,
);
