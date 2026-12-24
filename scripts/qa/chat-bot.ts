#!/usr/bin/env node
// A Bot to chat with on the isolated server (:4773), for chat QA without the lifecycle UI:
// a project folder named by the slug with a bot.json, and a pinned Supervised home thread on
// the fake provider. Prints {slug, projectId, threadId}. `--cleanup <projectId>` deletes it.
//
//   node scripts/qa/chat-bot.ts --slug chief-of-staff --name "Chief of Staff" --root /tmp/qa-bots
//   node scripts/qa/chat-bot.ts --cleanup <projectId>
//   node scripts/qa/chat-bot.ts --fill <threadId> --count 14     (queued echo turns, for paging)
//
// Never points anywhere but the isolated server: the token comes from `openbots --dev token`.
import "../lib/privateHome.mjs";

import { execFileSync } from "node:child_process";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { devRoot } from "../lib/ownHome.mjs";

// The stack that is already up: the dev root's, unless one is named.
process.env.OPEN_BOTS_DEV_DIR ||= devRoot();

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    slug: { type: "string", default: "chief-of-staff" },
    name: { type: "string", default: "Chief of Staff" },
    color: { type: "string", default: "#7c6cf2" },
    shape: { type: "string", default: "squircle" },
    description: { type: "string", default: "Runs my mornings: inbox, calendar and follow-ups. Drafts everything, asks before anything leaves." },
    root: { type: "string" },
    instance: { type: "string", default: "fake" },
    cleanup: { type: "string" },
    fill: { type: "string" },
    count: { type: "string", default: "14" },
    port: { type: "string", default: "4773" },
  },
});
if (["3773", "3774"].includes(values.port)) throw new Error("ports 3773/3774 belong to the user's live T3");

const token = (JSON.parse(execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", "token", "--json"], { encoding: "utf8" })) as { token: string }).token;
const options = { url: `http://127.0.0.1:${values.port}`, token };

if (values.fill) {
  // `--fill <threadId> --count N`: N short echo turns, queued one after another (history paging QA).
  const count = Number(values.count);
  for (let index = 1; index <= count; index += 1) {
    await withT3Script(options, (t3) => t3.send(values.fill!, `Note ${index}: keep this in the history.`, { mode: "queue" }));
  }
  process.stdout.write(`${JSON.stringify({ filled: values.fill, count })}\n`);
} else if (values.cleanup) {
  await withT3Script(options, (t3) => t3.deleteProject(values.cleanup!));
  process.stdout.write(`${JSON.stringify({ deleted: values.cleanup })}\n`);
} else {
  if (!values.root) throw new Error("--root <scratch dir> is required (never ~/.t3)");
  const workspaceRoot = path.join(path.resolve(values.root), values.slug);
  const bot = {
    specVersion: 1,
    id: values.slug,
    version: "1.0.0",
    name: values.name,
    description: values.description,
    avatar: { shape: values.shape, color: values.color },
    persona: { soul: "", rules: "Be brief." },
    provenance: { createdWith: "open-bots qa" },
  };
  // One call per step: each client method is already an Effect (no Effect import needed here).
  const projectId = await withT3Script(options, (t3) => t3.ensureProject({ workspaceRoot, title: values.name }));
  await withT3Script(options, (t3) => t3.writeFile(workspaceRoot, "bot.json", `${JSON.stringify(bot, null, 2)}\n`));
  const threadId = await withT3Script(options, (t3) =>
    t3.launchThread({ projectId, title: values.name, model: { instanceId: values.instance, model: "default" }, runtimeMode: "approval-required" }),
  );
  await withT3Script(options, (t3) => t3.pinThread(threadId));
  const result = { slug: values.slug, projectId, threadId, workspaceRoot };
  process.stdout.write(`${JSON.stringify(result)}\n`);
}
