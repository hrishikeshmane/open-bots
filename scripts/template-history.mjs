#!/usr/bin/env node
// The revisions of every first-party template (bot-kit `bots/templateHistory.json`): for each
// template, oldest first, the digest of each part a Bot keeps from it (its soul, its rules, each
// starter routine's prompt) and the rules' red lines, word for word. A Bot made from a template
// records the revision it was made from; an older Bot's revision is read off these digests (an
// exact match only), and bot-kit `bots/templateUpdate.ts` offers the newest one in its panel.
//
// The last revision of each template must be what `templates.ts` holds now (a bot-kit test fails
// otherwise). After changing a template's soul, rules or a routine prompt, append its new revision:
//
//   node scripts/template-history.mjs            exit 1 when a template differs from its last revision
//   node scripts/template-history.mjs --write    append a revision for each template that changed
//   node scripts/template-history.mjs --from-git print the history rebuilt from git (an audit of the file)
//
// A red line may only be added or tightened, never dropped. A revision whose rules lose an earlier
// red line needs that line in `reworded` (an update then keeps it in the Bot's rules beside the new
// wording), or, once a person has read both lines and judged the new one tighter, in `tightened`
// (old line → the line that replaces it). The bot-kit test checks both lists.
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const KIT = path.join(REPO_ROOT, "packages/bot-kit");
const HISTORY_FILE = path.join(KIT, "src/bots/templateHistory.json");
const TEMPLATES = "packages/bot-kit/src/bots/templates.ts";

/** One template's parts as a spec stores them (bot-kit `templateParts`, kept in step by its test). */
export function revisionOf(template, integrityOf) {
  return {
    soul: integrityOf(template.persona.soul.trim()),
    rules: integrityOf(template.persona.rules.trim()),
    routines: Object.fromEntries(template.starterRoutines.map((routine) => [routine.id, integrityOf(routine.prompt.trim())])),
    redLines: template.persona.rules.split("\n").map((line) => line.trim()).filter((line) => /^- Red lines?:/i.test(line)),
  };
}

const partsOf = (revision) => JSON.stringify([revision.soul, revision.rules, revision.routines, revision.redLines]);
const sameRevision = (a, b) => partsOf(a) === partsOf(b);

async function loadKit(srcDir) {
  const templates = await import(pathToFileURL(path.join(srcDir, "bots/templates.ts")).href);
  const digest = await import(pathToFileURL(path.join(srcDir, "domain/digest.ts")).href);
  return { all: [...templates.BOT_TEMPLATES, ...(templates.OPENBOT_TEMPLATE ? [templates.OPENBOT_TEMPLATE] : [])], integrityOf: digest.integrityOf };
}

/** `history` with a revision appended to each template whose current parts differ from its last one. */
async function withCurrent(history, kit) {
  const next = { ...history, templates: { ...history.templates } };
  const changed = [];
  for (const template of kit.all) {
    const revisions = next.templates[template.id] ?? [];
    const current = revisionOf(template, kit.integrityOf);
    const last = revisions.at(-1);
    if (last !== undefined && sameRevision(last, current)) continue;
    next.templates[template.id] = [...revisions, { revision: (last?.revision ?? 0) + 1, ...current }];
    changed.push(template.id);
  }
  return { next, changed };
}

async function fromGit() {
  const commits = execFileSync("git", ["-C", REPO_ROOT, "log", "--format=%H", "--follow", "--", TEMPLATES], { encoding: "utf8" }).trim().split("\n").reverse();
  // Inside bot-kit, so the old sources resolve its dependencies; removed after each read.
  let history = { templates: {} };
  for (const sha of commits) {
    const dir = fs.mkdtempSync(path.join(KIT, ".history-"));
    try {
      execFileSync("sh", ["-c", 'git -C "$1" archive "$2" packages/bot-kit/src | tar -x -C "$3" --strip-components=2', "sh", REPO_ROOT, sha, dir]);
      const kit = await loadKit(path.join(dir, "src"));
      history = (await withCurrent(history, kit)).next;
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  return history;
}

const main = async () => {
  const args = new Set(process.argv.slice(2));
  if (args.has("--from-git")) {
    process.stdout.write(`${JSON.stringify((await fromGit()).templates, null, 2)}\n`);
    return;
  }
  const history = JSON.parse(fs.readFileSync(HISTORY_FILE, "utf8"));
  const { next, changed } = await withCurrent(history, await loadKit(path.join(KIT, "src")));
  if (changed.length === 0) {
    process.stdout.write("template history: every template is at its last revision\n");
    return;
  }
  if (!args.has("--write")) {
    process.stderr.write(`template history: ${changed.join(", ")} changed since the last revision; run node scripts/template-history.mjs --write${os.EOL}`);
    process.exit(1);
  }
  fs.writeFileSync(HISTORY_FILE, `${JSON.stringify(next, null, 2)}\n`);
  process.stdout.write(`template history: new revision for ${changed.join(", ")}\n`);
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
