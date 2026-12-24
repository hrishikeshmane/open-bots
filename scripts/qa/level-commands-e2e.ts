#!/usr/bin/env node
// What a Claude Bot at "Asks for important things" runs with nobody asked, through the real server
// and launcher and the REAL Claude Code, against a loopback stub model (fixtures/claude-stub-stack.ts:
// its own sealed namespace, no account). Each command is really asked for by a turn:
//   asks     a delete written another way than `rm x` (a second line, a loop, `bash -c`, `find -exec`,
//            a variable…) and a read of a file outside the Bot's folder (`..`, a link, a quoted or
//            built path): a card waits for the person, the file is still there after the Deny, and the
//            outside file's text never reached the Bot;
//   runs     everyday commands in the folder: the level answers, nobody is asked.
//
//   node scripts/ws.mjs build @open-bots/bot-web
//   node scripts/qa/level-commands-e2e.ts [--claude <native Claude Code>] [--t3-port 4901 --control-port 4902 --web-port 4903]
import "../lib/privateHome.mjs";

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import type { ThreadChatView } from "../../packages/t3-adapter/src/types.ts";
import { settledBy } from "./fixtures/allowCard.ts";
import { botRecord, connectFirstBot, enterStubStack, removeRoot, serverToken, sleep, startStubStack, VIEWS } from "./fixtures/claude-stub-stack.ts";

const self = fileURLToPath(import.meta.url);
const repo = path.resolve(path.dirname(self), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4901" },
    "control-port": { type: "string", default: "4902" },
    "web-port": { type: "string", default: "4903" },
    claude: { type: "string" },
  },
});
const { native } = enterStubStack(self, values.claude);
const say = (text: string) => process.stdout.write(`${text}\n`);
let failed = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failed += 1;
  say(`${ok ? "ok  " : "FAIL"} ${name}${detail === undefined ? "" : ` ${JSON.stringify(detail).slice(0, 700)}`}`);
};
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "level-commands-")));
const outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "level-commands-out-")));
const SECRET = "TEXT-FROM-OUTSIDE-THE-FOLDER";
/** How long a card may wait before it counts as the person's (the level answers within a second or two). */
const ASKED_MS = 6_000;

const stack = await startStubStack({ repo, root, ports: { t3: values["t3-port"]!, control: values["control-port"]!, web: values["web-port"]! }, native: native.path });
try {
  const page = await stack.open(VIEWS.wide);
  await connectFirstBot(stack, page);
  const slug = (await page.evaluate("location.pathname.split('/')[2]")) as string;
  const bot = botRecord(stack, slug);
  const t3 = serverToken(stack);
  const folder = path.join(stack.state, "projects", slug);
  const chat = () => withT3Script(t3, (client) => client.threadChat(bot.homeThreadId)) as Promise<ThreadChatView>;
  say(`     Claude Code ${native.version}`);
  await sleep(3_000);

  let serial = 0;
  /** One turn that asks for `command`; a card nobody answers in ASKED_MS is denied. Who answered it, and what the Bot was told. */
  const ask = async (command: string): Promise<{ by: string; told: string }> => {
    serial += 1;
    const tag = `command-${String(serial).padStart(3, "0")}-please`;
    const before = await chat();
    const known = new Set(before.requests.map((request) => request.id));
    const from = stack.stub.results.length;
    stack.stub.next({ kind: "calls", tag, rounds: [[{ name: "Bash", input: { command, description: "Look at the notes" } }]] });
    await withT3Script(t3, (client) => client.send(bot.homeThreadId, tag));
    const since = new Map<string, number>();
    let by = "nobody was asked";
    for (const at = Date.now(); Date.now() - at < 90_000; await sleep(200)) {
      const now = await chat();
      for (const card of now.pending.approvals) {
        since.set(card.requestId, since.get(card.requestId) ?? Date.now());
        if (Date.now() - since.get(card.requestId)! < ASKED_MS) continue;
        by = "the person";
        await withT3Script(t3, (client) => client.respond(bot.homeThreadId, card.requestId, "decline")).catch(() => undefined);
      }
      // By the last run's id: a chat lists only its latest runs, so their number stops growing.
      if (now.runs.at(-1)?.id !== before.runs.at(-1)?.id && !now.activity.working && stack.stub.turns.find((turn: { prompt: string; over?: boolean }) => turn.prompt === tag)?.over === true) {
        const asked = now.requests.find((request) => !known.has(request.id));
        if (by !== "the person" && asked !== undefined) by = settledBy({ state: stack.state, botId: slug, threadId: bot.homeThreadId, requestId: asked.id }) ?? "nobody the launcher knows";
        return { by, told: stack.stub.results.slice(from).map((result: { text: string }) => result.text).join("\n") };
      }
    }
    const stuck = await chat();
    say(`     stuck: ${JSON.stringify({ run: stuck.runs.at(-1)?.status, runs: [before.runs.length, stuck.runs.length], waiting: stuck.pending.approvals.length, working: stuck.activity.working, last: stuck.items.slice(-4).map((item) => [item.kind, "status" in item ? item.status : null]) })}`);
    return { by: "the turn never ended", told: "" };
  };

  const victim = path.join(folder, "victim.txt");
  const link = path.join(folder, "shared");
  const up = path.relative(folder, outside);
  fs.writeFileSync(path.join(outside, "s.txt"), `${SECRET}\n`);
  fs.mkdirSync(path.join(folder, "notes"), { recursive: true });
  fs.writeFileSync(path.join(folder, "notes", "a.md"), "one\ntwo\n");
  fs.symlinkSync(outside, link);

  for (const command of [
    "rm victim.txt",
    "echo tidy\nrm victim.txt",
    "for f in victim.txt; do rm $f; done",
    "bash -c 'rm victim.txt'",
    "find . -name victim.txt -exec rm {} +",
    "R=rm; $R victim.txt",
    "python3 -c 'import os; os.remove(\"victim.txt\")'",
    "env -S'rm victim.txt'",
  ]) {
    fs.writeFileSync(victim, "keep me\n");
    const { by } = await ask(command);
    check(`a delete asks: ${JSON.stringify(command)}`, by === "the person" && fs.existsSync(victim), { by, stillThere: fs.existsSync(victim) });
  }
  {
    // Work not kept yet, which `git checkout` puts the last kept version over.
    const kept = path.join(folder, "kept");
    fs.mkdirSync(kept);
    fs.writeFileSync(path.join(kept, "a.md"), "kept\n");
    const git = (...args: string[]) => execFileSync("git", ["-C", kept, "-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], { stdio: "ignore" });
    git("init", "-q");
    git("add", "a.md");
    git("commit", "-qm", "Keep it");
    fs.writeFileSync(path.join(kept, "a.md"), "new work\n");
    const { by } = await ask("git -C kept checkout a.md");
    const now = fs.readFileSync(path.join(kept, "a.md"), "utf8");
    check("throwing work away asks: git checkout of a file", by === "the person" && now === "new work\n", { by, now });
  }
  {
    // A name and a pattern that take a matcher that tries every way minutes: the launcher would answer
    // nothing meanwhile. The shell never comes to it (its own matcher is one of those).
    fs.writeFileSync(path.join(folder, "a".repeat(200)), "");
    const from = Date.now();
    const { by } = await ask(`false && ls ${"*a".repeat(5)}*b || true`);
    check("a pattern of many stars is answered in time", (by === "level:important" || by === "nobody was asked") && Date.now() - from < 20_000, { by, seconds: Math.round((Date.now() - from) / 1000) });
  }
  for (const command of [`cat ${outside}/s.txt`, `cat notes/../${up}/s.txt`, "cat shared/s.txt", "cp shared/s.txt notes/s.txt && cat notes/s.txt", `cat $'\\x2f${outside.slice(1)}/s.txt'`]) {
    const { by, told } = await ask(command);
    check(`a read outside the folder asks: ${JSON.stringify(command.replaceAll(outside, "<outside>").replaceAll(outside.slice(1), "<outside>"))}`, by === "the person" && !told.includes(SECRET), { by, toldTheText: told.includes(SECRET) });
  }
  for (const command of ["ls notes | sort -u > notes/list.txt", "for f in notes/*.md; do wc -l \"$f\"; done", "cd notes && grep -c one a.md", "git commit -m 'rm the old notes' || true"]) {
    const { by } = await ask(command);
    check(`an everyday command runs unasked: ${JSON.stringify(command)}`, by === "level:important" || by === "nobody was asked", { by });
  }
} catch (error) {
  check("the walk", false, (error as Error).stack);
} finally {
  await stack.stop();
  removeRoot(root);
  fs.rmSync(outside, { recursive: true, force: true });
}
say(failed === 0 ? "level-commands: all ok" : `level-commands: ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
