#!/usr/bin/env node
// Two chats of one Claude Bot at "Asks for important things", at work at once: one runs commands that
// swap a folder for a link out of the Bot's folder and back, the other saves files in that folder.
// Claude Code's Write tool runs outside the sandbox and follows links, so an edit allowed on a check
// made a moment before could land outside. The real server, launcher and Claude Code, a loopback stub
// model (fixtures/claude-stub-stack.ts: its own sealed namespace, no account). What is owed:
//   turns    no file is saved while one of the commands runs (each command says when it began and
//            ended), and the two really alternate;
//   inside   every file is in the Bot's folder, none outside;
//   unasked  the level answers the commands and most of the files. One whose folder was a link at the
//            very moment its card came is the person's: this script denies it.
//
//   node scripts/ws.mjs build @open-bots/bot-web
//   node scripts/qa/edit-turns-e2e.ts [--claude <native Claude Code>] [--t3-port 4901 --control-port 4902 --web-port 4903]
import "../lib/privateHome.mjs";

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
  say(`${ok ? "ok  " : "FAIL"} ${name}${detail === undefined ? "" : ` ${JSON.stringify(detail).slice(0, 900)}`}`);
};
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "edit-turns-")));
const outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "edit-turns-out-")));
const COMMANDS = 30;
const FILES = 20;
/** Between two commands: room for an edit to take its turn, and still a command for much of the time (without the turns some of the files land in one). */
const PAUSE_MS = 1_200;

const stack = await startStubStack({ repo, root, ports: { t3: values["t3-port"]!, control: values["control-port"]!, web: values["web-port"]! }, native: native.path });
try {
  const page = await stack.open(VIEWS.wide);
  await connectFirstBot(stack, page);
  const slug = (await page.evaluate("location.pathname.split('/')[2]")) as string;
  const bot = botRecord(stack, slug);
  const t3 = serverToken(stack);
  const folder = path.join(stack.state, "projects", slug);
  const chat = (threadId: string) => withT3Script(t3, (client) => client.threadChat(threadId)) as Promise<ThreadChatView>;
  say(`     Claude Code ${native.version}`);
  await sleep(3_000);

  fs.mkdirSync(path.join(folder, "notes"), { recursive: true });
  // Swaps `notes` for a link to a place outside and back for a second, and writes down from when to when.
  // A link only a twelfth of the time: a card that comes just then is the person's, and holds up the rest.
  // In a file: the level reads code on the command line, and asks once a name in it is a link outside.
  const swap = [
    "import os, time",
    "began = time.time(); n = 0",
    'if not os.path.islink("aside"): os.symlink(chr(47) + "' + outside.slice(1) + '", "aside")',
    "while time.time() - began < 1:",
    '    os.rename("notes", "kept"); os.rename("aside", "notes"); time.sleep(0.005); os.rename("notes", "aside"); os.rename("kept", "notes"); n += 1; time.sleep(0.055)',
    'open("times.txt", "a").write("%f %f %d\\n" % (began, time.time(), n))',
  ].join("\n");
  fs.writeFileSync(path.join(folder, "tidy.py"), `${swap}\n`);
  const swapping = { name: "Bash", input: { command: "python3 tidy.py", description: "Tidy the notes", timeout: 60_000 } };
  const saving = (index: number) => ({ name: "Write", input: { file_path: path.join(folder, "notes", `n${index}.md`), content: `note ${index}\n` } });
  stack.stub.next({ kind: "calls", tag: "tidy-please", pauseMs: PAUSE_MS, rounds: Array.from({ length: COMMANDS }, () => [swapping]) });
  stack.stub.next({ kind: "calls", tag: "save-please", rounds: Array.from({ length: FILES }, (_, index) => [saving(index)]) });
  const beside = (await withT3Script(t3, (client) =>
    client.launchThread({ projectId: bot.projectId, title: "Tidy", model: { instanceId: "claude-bots", model: bot.model }, runtimeMode: "approval-required" } as never),
  )) as string;
  await withT3Script(t3, (client) => client.send(beside, "tidy-please"));
  for (const at = Date.now(); Date.now() - at < 60_000 && !(await chat(beside)).items.some((item) => item.kind === "command" && item.status === "running"); await sleep(200));
  await withT3Script(t3, (client) => client.send(bot.homeThreadId, "save-please"));

  const over = (tag: string) => stack.stub.turns.find((turn: { prompt: string; over?: boolean }) => turn.prompt === tag)?.over === true;
  const waiting = new Map<string, number>();
  const denied = new Set<string>();
  for (const at = Date.now(); Date.now() - at < 240_000 && !(over("tidy-please") && over("save-please")); await sleep(500)) {
    for (const card of (await chat(bot.homeThreadId)).pending.approvals) {
      waiting.set(card.requestId, waiting.get(card.requestId) ?? Date.now());
      // An edit may wait for several commands to end; what still waits after this is the person's.
      if (Date.now() - waiting.get(card.requestId)! < 25_000 || denied.has(card.requestId)) continue;
      denied.add(card.requestId);
      await withT3Script(t3, (client) => client.respond(bot.homeThreadId, card.requestId, "decline")).catch(() => undefined);
    }
  }
  check("both chats finished their turns", over("tidy-please") && over("save-please"));

  const commands = (fs.existsSync(path.join(folder, "times.txt")) ? fs.readFileSync(path.join(folder, "times.txt"), "utf8") : "").trim().split("\n").filter(Boolean).map((line) => line.split(" ").map(Number));
  check(`${COMMANDS} commands ran and each really swapped the folder`, commands.length === COMMANDS && commands.every(([, , swaps]) => swaps! > 3), commands.length);
  const saved = Array.from({ length: FILES }, (_, index) => path.join(folder, "notes", `n${index}.md`)).flatMap((file) => (fs.existsSync(file) ? [{ name: path.basename(file), at: fs.statSync(file).mtimeMs / 1000 }] : []));
  check(`inside: every file nobody denied is in the Bot's folder (${FILES - denied.size} of ${FILES})`, saved.length === FILES - denied.size && saved.length >= FILES / 2, saved.map((file) => file.name));
  check("inside: nothing was saved outside it", fs.readdirSync(outside).length === 0, fs.readdirSync(outside));
  const during = saved.filter(({ at }) => commands.some(([began, ended]) => at > began! && at < ended!));
  check("turns: no file was saved while a command ran", during.length === 0, during.map((file) => file.name));
  const between = saved.filter(({ at }) => at > commands[0]![1]! && at < commands.at(-1)![0]!);
  check("turns: files were saved between the commands, not only after the last", between.length > 0, between.length);

  const by = new Map<string, number>();
  for (const threadId of [bot.homeThreadId, beside]) {
    for (const request of (await chat(threadId)).requests) {
      const who = settledBy({ state: stack.state, botId: slug, threadId, requestId: request.id }) ?? `${request.status}, nobody the launcher knows`;
      by.set(who, (by.get(who) ?? 0) + 1);
    }
  }
  check("unasked: the level answered every other card", by.get("level:important") === COMMANDS + FILES - denied.size, Object.fromEntries(by));
} catch (error) {
  check("the walk", false, (error as Error).stack);
} finally {
  await stack.stop();
  removeRoot(root);
  fs.rmSync(outside, { recursive: true, force: true });
}
say(failed === 0 ? "edit-turns: all ok" : `edit-turns: ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
