#!/usr/bin/env node
// The mockup's roster on the isolated server (:4773), for roster QA: eight Bots in the launcher's
// Bot root (`<state>/projects/<slug>`, where the Bot directory lists them) with a bot.json and a
// pinned Supervised home thread on the fake provider, driven into the states the sidebar shows:
// needs you (a pending approval), working (a long step), unread (a finished reply), idle (none).
// Placement (sections, pins, tags) is BotState: roster-screens/roster-measure set it in the page
// through ~/lib/bots (Vite's dev server); `--placed` stores it here instead (a folder made through
// the control API and an adopted BotState with the mockup's placement), for a production build
// (roster-e2e's private stack). Prints a manifest (written 0600 with --out); keep it for --cleanup.
//
//   node scripts/qa/roster-bots.ts --out /tmp/f1-bots.json [--prefix f1] [--placed]
//   node scripts/qa/roster-bots.ts --again /tmp/f1-bots.json [--only inbox-triage,…]   (re-drive; default: working + approval)
//   node scripts/qa/roster-bots.ts --again /tmp/f1-bots.json --work talent-scout,latency-watch   (long runs)
//   node scripts/qa/roster-bots.ts --cleanup /tmp/f1-bots.json      (stop runs; delete projects, folders, BotState)
//
// Never points anywhere but an isolated server: the T3 token comes from `openbots --dev token`,
// the control API token from `<state>/control/token`, both for `$OPEN_BOTS_DEV_DIR` (default
// ~/opne-bots-dev); the server on `--port` (default `$OPEN_BOTS_SERVER_PORT`, else 4773) and the control
// API on `--control-port` (default `$OPEN_BOTS_CONTROL_PORT`, else 4779). A private stack's
// scratch env reaches only that stack (roster-e2e.mjs).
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
import { mockupLayout } from "./roster-lib.mjs";
import { devRoot } from "../lib/ownHome.mjs";
import { serverPortFromEnv } from "../lib/serverPort.mjs";

// The stack that is already up: the dev root's, unless one is named.
process.env.OPEN_BOTS_DEV_DIR ||= devRoot();

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    out: { type: "string" },
    prefix: { type: "string", default: "f1" },
    again: { type: "string" },
    only: { type: "string" },
    work: { type: "string" },
    cleanup: { type: "string" },
    port: { type: "string", default: serverPortFromEnv(process.env, "4773") },
    "control-port": { type: "string", default: process.env.OPEN_BOTS_CONTROL_PORT ?? "4779" },
    instance: { type: "string", default: "fake" },
    placed: { type: "boolean", default: false },
  },
});
for (const port of [values.port, values["control-port"]]) {
  if (["3773", "3774"].includes(port)) throw new Error("ports 3773/3774 belong to the user's live T3");
}

const token = (JSON.parse(execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", "token", "--json"], { encoding: "utf8" })) as { token: string }).token;
const options = { url: `http://127.0.0.1:${values.port}`, token };
const stateRoot = path.resolve(process.env.OPEN_BOTS_DEV_DIR ?? devRoot());
if (/[\\/]\.t3([\\/]|$)/.test(stateRoot)) throw new Error("never under ~/.t3");
const control = makeControlClient({
  url: `http://127.0.0.1:${values["control-port"]}`,
  token: fs.readFileSync(path.join(stateRoot, "control", "token"), "utf8").trim(),
});

const say = (text: string) => `/script ${JSON.stringify({ steps: [{ say: text }] })}`;
const WORKING = `/script ${JSON.stringify({ steps: [{ say: "Sourcing SF infra · 3 of 5" }, { slow: "Reading candidate profiles", ms: 900_000 }] })}`;
const APPROVAL = "/script approval";

/** The mockup's roster (docs/hld/mockup.html): its names, shapes and colors. */
const BOTS: ReadonlyArray<{ readonly slug: string; readonly name: string; readonly shape: string; readonly color: string; readonly prompt: string | null }> = [
  { slug: "chief-of-staff", name: "Chief of Staff", shape: "squircle", color: "#7c6cf2", prompt: APPROVAL },
  { slug: "inbox-triage", name: "Inbox Triage", shape: "circle", color: "#f2785c", prompt: say("Archived 14 newsletters") },
  { slug: "expense-manager", name: "Expense Manager", shape: "blob", color: "#3fb68b", prompt: say("Weekly summary is up") },
  { slug: "talent-scout", name: "Talent Scout", shape: "pill", color: "#4b9cf5", prompt: WORKING },
  { slug: "latency-watch", name: "Latency Watch", shape: "flower", color: "#e6609a", prompt: say("Quiet · p95 steady at 780ms") },
  { slug: "travel-planner", name: "Travel Planner", shape: "drop", color: "#eda93b", prompt: say("Kyoto itinerary drafted — 2 options") },
  { slug: "apartment-hunter", name: "Apartment Hunter", shape: "hexagon", color: "#14a8a0", prompt: say("3 new listings match your filters") },
  { slug: "meal-planner", name: "Meal Planner", shape: "triangle", color: "#e2477a", prompt: null },
];

interface Manifest {
  readonly root: string;
  readonly bots: ReadonlyArray<{ readonly slug: string; readonly name: string; readonly projectId: string; readonly threadId: string }>;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8")) as Manifest;

/** Oldest activity first, so the recency list reads like the mockup's (Talent Scout on top). */
const DRIVE_ORDER = ["apartment-hunter", "travel-planner", "expense-manager", "inbox-triage", "chief-of-staff", "latency-watch", "talent-scout"];

async function drive(manifest: Manifest, only?: ReadonlyArray<string>) {
  for (const slug of DRIVE_ORDER) {
    const bot = BOTS.find((candidate) => candidate.slug === slug)!;
    const entry = manifest.bots.find((candidate) => candidate.slug.endsWith(bot.slug));
    if (!entry || bot.prompt === null || (only && !only.includes(bot.slug))) continue;
    await withT3Script(options, (t3) => t3.send(entry.threadId, bot.prompt!));
    // Finished replies land in order, so the recency list matches the mockup's.
    await sleep(900);
  }
}

if (values.cleanup) {
  const manifest = read(values.cleanup);
  for (const bot of manifest.bots) {
    await withT3Script(options, (t3) => t3.interrupt(bot.threadId)).catch(() => undefined);
    await withT3Script(options, (t3) => t3.deleteProject(bot.projectId)).catch(() => undefined);
    await control.removeBotFolder(bot.slug);
    await control.removeBotState(bot.slug);
    await control.removeConnectors(bot.slug);
  }
  process.stdout.write(`${JSON.stringify({ deleted: manifest.bots.map((bot) => bot.slug) })}\n`);
} else if (values.again && values.work) {
  // `--again <manifest> --work a,b`: start the long working step on those Bots (Stop all QA).
  const manifest = read(values.again);
  const names = values.work.split(",");
  for (const name of names) {
    const entry = manifest.bots.find((candidate) => candidate.slug.endsWith(name));
    if (entry) await withT3Script(options, (t3) => t3.send(entry.threadId, WORKING));
  }
  process.stdout.write(`${JSON.stringify({ working: names })}\n`);
} else if (values.again) {
  const manifest = read(values.again);
  const only = values.only ? values.only.split(",") : ["talent-scout", "chief-of-staff"];
  await drive(manifest, only);
  process.stdout.write(`${JSON.stringify({ again: only })}\n`);
} else {
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`control API: ${listing.error}`);
  const root = listing.value.root;
  const bots: Array<Manifest["bots"][number]> = [];
  // --placed: the mockup's sections, pins and tags, stored with each Bot's BotState.
  const placements = mockupLayout((name: string) => `${values.prefix}-${name}`).placements as Record<string, unknown>;
  const environmentId = values.placed ? ((await (await fetch(`${options.url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId : null;
  for (const bot of BOTS) {
    const slug = `${values.prefix}-${bot.slug}`;
    if (listing.value.bots.some((entry) => entry.botId === slug)) throw new Error(`${slug} already exists; clean it up first`);
    const workspaceRoot = path.join(root, slug);
    if (values.placed) {
      const made = await control.createBotFolder(slug);
      if (!made.ok) throw new Error(`folder ${slug}: ${made.error}`);
    }
    const spec = {
      specVersion: 1,
      id: slug,
      version: "1.0.0",
      name: bot.name,
      description: `QA roster Bot (${bot.name}).`,
      avatar: { shape: bot.shape, color: bot.color },
      persona: { soul: "", rules: "Be brief." },
      provenance: { createdWith: "open-bots qa roster" },
    };
    const botJson = `${JSON.stringify(spec, null, 2)}\n`;
    const model = { instanceId: values.instance!, model: "default" };
    const projectId = await withT3Script(options, (t3) => t3.ensureProject({ workspaceRoot, title: bot.name }));
    await withT3Script(options, (t3) => t3.writeFile(workspaceRoot, "bot.json", botJson));
    // A Bot's instructions, as a real one has (a group chat copies them into its seat: roomSeats.mjs).
    await withT3Script(options, (t3) => t3.writeFile(workspaceRoot, "AGENTS.md", `# ${bot.name}\n\n${spec.persona.rules}\n`));
    const threadId = await withT3Script(options, (t3) => t3.launchThread({ projectId, title: bot.name, model, runtimeMode: "approval-required" }));
    await withT3Script(options, (t3) => t3.pinThread(threadId));
    if (environmentId !== null) {
      const adopted = botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot, homeThreadId: threadId, spec: spec as never, model, now: new Date().toISOString() })) as Record<string, unknown>;
      const saved = await control.putBotState(slug, { ...adopted, placement: placements[slug], generated: { "bot.json": integrityOf(botJson) } }, { create: true });
      if (!saved.ok) throw new Error(`BotState ${slug}: ${saved.error}`);
    }
    bots.push({ slug, name: bot.name, projectId, threadId });
  }
  const manifest: Manifest = { root, bots };
  if (values.out) fs.writeFileSync(values.out, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
  await drive(manifest);
  process.stdout.write(`${JSON.stringify(manifest)}\n`);
}
