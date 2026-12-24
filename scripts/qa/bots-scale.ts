#!/usr/bin/env node
// Many Bots on the isolated server (:4773), for performance QA (QA-042): `--count` Bots in the
// launcher's Bot root, each a real one (exclusive folder, every persona file, a pinned
// Supervised home thread, BotState with digests) plus `--extra-threads` idle threads each. No
// turns run. Prints a manifest (written 0600 with --out); keep it for --cleanup.
//
//   node scripts/qa/bots-scale.ts --count 40 --extra-threads 1 --out /tmp/x/scale.json [--prefix scale]
//   node scripts/qa/bots-scale.ts --cleanup /tmp/x/scale.json
//
// Never points anywhere but the isolated server: the T3 token comes from `openbots --dev token`,
// the control API token from `<state>/control/token`.
import "../lib/privateHome.mjs";

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { BOT_COLORS, botStateJson, draftFromTemplate, newBotState, planNewBot } from "../../packages/bot-kit/src/bots/index.ts";
import { AVATAR_SHAPES } from "../../packages/bot-kit/src/domain/index.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { devRoot } from "../lib/ownHome.mjs";
import { serverPortFromEnv } from "../lib/serverPort.mjs";

// The stack that is already up: the dev root's, unless one is named.
process.env.OPEN_BOTS_DEV_DIR ||= devRoot();

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    count: { type: "string", default: "40" },
    "extra-threads": { type: "string", default: "1" },
    prefix: { type: "string", default: "scale" },
    out: { type: "string" },
    cleanup: { type: "string" },
    port: { type: "string", default: serverPortFromEnv(process.env, "4773") },
    "control-port": { type: "string", default: process.env.OPEN_BOTS_CONTROL_PORT ?? "4779" },
    instance: { type: "string", default: "fake" },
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

interface Manifest {
  readonly bots: ReadonlyArray<{ readonly slug: string; readonly projectId: string }>;
}

if (values.cleanup) {
  const manifest = JSON.parse(fs.readFileSync(values.cleanup, "utf8")) as Manifest;
  for (const bot of manifest.bots) {
    await withT3Script(options, (t3) => t3.deleteProject(bot.projectId)).catch(() => undefined);
    await control.removeBotFolder(bot.slug);
    await control.removeBotState(bot.slug);
    await control.removeConnectors(bot.slug);
  }
  process.stdout.write(`${JSON.stringify({ deleted: manifest.bots.length })}\n`);
} else {
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`control API: ${listing.error}`);
  // The server names its own environment, so a server with no Bots yet can be seeded too.
  const environmentId = ((await (await fetch(`${options.url}/.well-known/t3/environment`)).json()) as { environmentId?: string }).environmentId;
  if (!environmentId) throw new Error(`the server at ${options.url} did not name its environment`);
  const model = { instanceId: values.instance, model: "default" };
  const taken = new Set(listing.value.taken);
  const bots: Array<Manifest["bots"][number]> = [];
  const count = Number(values.count);
  const extra = Number(values["extra-threads"]);
  try {
    for (let index = 0; index < count; index += 1) {
      const name = `${values.prefix} ${String(index + 1).padStart(2, "0")}`;
      const draft = {
        ...draftFromTemplate(undefined, { model, avatar: { shape: AVATAR_SHAPES[index % AVATAR_SHAPES.length]!, color: BOT_COLORS[index % BOT_COLORS.length]!.hex } }),
        name,
        section: index % 3 === 0 ? "Work" : "",
        pinned: index % 7 === 0,
      };
      const plan = planNewBot({ draft, context: { root: listing.value.root, taken, now: new Date().toISOString(), createdWith: "open-bots qa scale" } });
      taken.add(plan.slug);
      const folder = await control.createBotFolder(plan.slug);
      if (!folder.ok) throw new Error(`${plan.slug}: ${folder.error}`);
      const projectId = await withT3Script(options, (t3) => t3.ensureProject({ workspaceRoot: plan.workspaceRoot, title: name }));
      bots.push({ slug: plan.slug, projectId });
      for (const [file, contents] of Object.entries(plan.files)) await withT3Script(options, (t3) => t3.writeFile(plan.workspaceRoot, file, contents));
      const homeThreadId = await withT3Script(options, (t3) => t3.launchThread({ projectId, title: name, model, runtimeMode: "approval-required" }));
      await withT3Script(options, (t3) => t3.pinThread(homeThreadId));
      for (let thread = 0; thread < extra; thread += 1) {
        await withT3Script(options, (t3) => t3.launchThread({ projectId, title: `${name} side chat ${thread + 1}`, model }));
      }
      const state = newBotState({ plan, environmentId, projectId, homeThreadId, routineTasks: {}, now: new Date().toISOString() });
      const stored = await control.putBotState(plan.slug, botStateJson(state), { create: true });
      if (!stored.ok) throw new Error(`${plan.slug} state: ${stored.error}`);
    }
  } finally {
    if (values.out) fs.writeFileSync(values.out, `${JSON.stringify({ bots }, null, 2)}\n`, { mode: 0o600 });
  }
  process.stdout.write(`${JSON.stringify({ created: bots.length, slugs: [bots[0]?.slug, bots.at(-1)?.slug] })}\n`);
}
