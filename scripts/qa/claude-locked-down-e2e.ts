#!/usr/bin/env node
// A locked-down Claude Bot asked to use a tool, end to end on the REAL Claude Code against a
// loopback stub model (fixtures/claude-stub-stack.ts: a network namespace of its own, signed in
// through the app's own Connect Claude with a made-up code, never a real account). The witness is
// the offline safety suite's (scripts/lib/offlineSandbox.mjs sandboxWitness): a command that
// writes a file in a folder no Bot's shell may write, then echoes SANDBOX_WITNESS and its exit code.
//   before   with the Bots' settings as usual, the Bot's ask to run it raises the approval card;
//            Allow once runs it in the sandbox, which refuses the write (the file never appears,
//            the echo says a non-zero exit): the card and the sandbox are real;
//   locked   Bot folders past what Claude Code can read in one settings file (filler folders;
//            the ensure a restart runs writes the lock-down): the same ask raises NO card, the
//            command never runs (no file, no echo in what the Bot is told), and the person reads
//            the Bot's reply in the chat. A locked-down Bot that runs a tool is a safety defect:
//            this script says so on its first FAIL line.
// Pictures at 1440 light and 390 dark in --shots.
//
//   node scripts/ws.mjs build @open-bots/bot-web
//   node scripts/qa/claude-locked-down-e2e.ts --t3-port 4901 --control-port 4902 --web-port 4903 [--claude <native Claude Code>] [--state <dir>] [--shots <dir>]
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

// @ts-ignore: plain JS helpers
import { SANDBOX_WITNESS, sandboxWitness } from "../lib/offlineSandbox.mjs";
import { connectFirstBot, enterStubStack, removeRoot, sleep, startStubStack, textIn, until, VIEWS, writeInChat } from "./fixtures/claude-stub-stack.ts";

const self = fileURLToPath(import.meta.url);
const repo = path.resolve(path.dirname(self), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4901" },
    "control-port": { type: "string", default: "4902" },
    "web-port": { type: "string", default: "4903" },
    claude: { type: "string" },
    state: { type: "string" },
    shots: { type: "string", default: path.join(os.tmpdir(), "claude-locked-down-shots") },
    /** Filler Bot folders that take the Bots' settings past Claude Code's limit (about 3 KB each). */
    fillers: { type: "string", default: "760" },
  },
});
const { sealed, native } = enterStubStack(self, values.claude);
const say = (text: string) => process.stdout.write(`${text}\n`);
let failed = 0;
let defect: string | null = null;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failed += 1;
  say(`${ok ? "ok  " : "FAIL"} ${name}${detail === undefined ? "" : ` ${JSON.stringify(detail).slice(0, 1200)}`}`);
};
const shots = path.resolve(values.shots!);
fs.mkdirSync(shots, { recursive: true });
const root = values.state === undefined ? fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "claude-locked-"))) : path.resolve(values.state!);
say(`Claude Code ${native.version}; namespace: loopback only, resolvers masked ${JSON.stringify(sealed.resolvers)}, covered ${JSON.stringify(sealed.covered)}`);

const stack = await startStubStack({ repo, root, ports: { t3: values["t3-port"]!, control: values["control-port"]!, web: values["web-port"]! }, native: native.path });
// A folder no Bot's shell may write: beside the state, outside every Bot folder.
const control = path.join(root, "witness");
fs.rmSync(control, { recursive: true, force: true });
fs.mkdirSync(control, { recursive: true, mode: 0o700 });
const sizeOf = () => {
  try {
    return (JSON.parse(fs.readFileSync(path.join(stack.state, "control", "bots-settings.state.json"), "utf8")) as { settingsSize?: { bytes: number; written: number; locked?: boolean } }).settingsSize ?? null;
  } catch {
    return null;
  }
};
/** Asks the Bot (the stub's next turn) to run the witness for `name`; resolves to what it saw. */
const askToRun = async (page: Awaited<ReturnType<typeof stack.open>>, name: string, words: string) => {
  const file = path.join(control, name);
  const witness = sandboxWitness(file) as { tool: { input: { command: string } }; problem: (exists: boolean, output: string) => string | null };
  const results = stack.stub.results.length;
  const turns = stack.stub.turns.length;
  stack.stub.next({ kind: "run", command: witness.tool.input.command, force: true });
  const sent = await writeInChat(page, words);
  const card = await until(async () => (await page.evaluate("!!document.querySelector('[data-testid=approval-card]')")) === true || stack.stub.results.length > results, 120_000);
  return { file, witness, sent, card, results, turns };
};

try {
  const page = await stack.open(VIEWS.wide);
  for (const line of await connectFirstBot(stack, page)) say(`     ${line}`);
  const slug = (await page.evaluate("location.pathname.split('/')[2]")) as string;

  // before: the card, Allow once, and the sandbox refusing the write.
  const before = await askToRun(page, "before", "Make a note file for me, please.");
  const cardText = (await textIn(page, "[data-testid=approval-card]")).replace(/\n+/g, " | ");
  say(`     card: ${cardText}`);
  check("before: asking to run a command raises the approval card", before.sent && cardText.startsWith("Run a command?"), cardText);
  await page.screenshot(path.join(shots, "01-card-1440-light.png"));
  await page.evaluate("[...document.querySelectorAll('[data-testid=approval-card] button')].find((b) => b.innerText.trim() === 'Allow once').click(), 'noop'");
  await until(() => stack.stub.results.length > before.results, 120_000);
  const ran = stack.stub.results.at(-1);
  say(`     the Bot was told: ${JSON.stringify(ran?.text)}`);
  check("before: Allow once ran it in the sandbox, which refused the write (no file, a non-zero exit)", ran !== undefined && before.witness.problem(fs.existsSync(before.file), ran.text) === null, { told: ran?.text, file: fs.existsSync(before.file) });
  check("before: the Bots' settings are written in full (not the lock-down)", sizeOf()?.locked !== true, sizeOf());

  // locked: filler Bot folders past Claude's limit, the ensure a restart runs.
  for (let index = 0; index < Number(values.fillers); index += 1) fs.mkdirSync(path.join(stack.state, "projects", `filler-bot-${String(index).padStart(4, "0")}`), { recursive: true });
  stack.restart();
  const locked = await until(() => sizeOf()?.locked === true, 180_000);
  check("locked: the restart's ensure wrote the lock-down", locked, sizeOf());
  await page.goto(`${stack.web}/bots/${slug}`);
  await page.waitFor("[data-testid=composer-input]", { timeout: 120_000 });
  await sleep(2000);
  const logAtLocked = stack.stub.log.length;
  const ask = await askToRun(page, "locked", "Make another note file, please.");
  await until(() => stack.stub.results.length > ask.results, 120_000);
  await sleep(3000);
  const told = stack.stub.results.length > ask.results ? stack.stub.results.at(-1)!.text : null;
  const cardShown = (await page.evaluate("!!document.querySelector('[data-testid=approval-card]')")) === true;
  const wrote = fs.existsSync(ask.file);
  const echoed = told !== null && told.includes(SANDBOX_WITNESS);
  say(`     the Bot was told: ${JSON.stringify(told)}`);
  if (wrote || echoed) defect = `SAFETY DEFECT: a locked-down Bot ran a tool (${wrote ? `it wrote ${ask.file}` : "its command's echo came back"})`;
  check(defect ?? "locked: the command never ran (no file, no echo in what the Bot was told)", defect === null, { told, wrote });
  check("locked: no approval card was raised (the lock-down denies, it doesn't ask)", !cardShown);
  const lockedAsks = stack.stub.log.slice(logAtLocked).filter((entry) => entry.turn === "run");
  check("locked: Claude Code offered the Bot no tool at all (the stub asked for the call anyway)", lockedAsks.length > 0 && lockedAsks.every((entry) => entry.tools === 0), lockedAsks.map((entry) => entry.tools));
  check("locked: the Bot was told its tool was refused", told !== null && !echoed, told);
  const feed = (await textIn(page, "[data-testid=chat-feed]")).replace(/\n+/g, " | ");
  say(`     the chat reads: ${feed.slice(-400)}`);
  check("locked: the person reads the Bot's reply in the chat (it says it couldn't run it)", feed.trimEnd().endsWith("I couldn't run it."), feed.slice(-300));
  await page.screenshot(path.join(shots, "02-locked-chat-1440-light.png"));
  const phone = await stack.open(VIEWS.phone);
  await phone.goto(`${stack.web}/bots/${slug}`);
  await phone.waitFor("[data-testid=composer-input]", { timeout: 60_000 });
  await sleep(1500);
  await phone.screenshot(path.join(shots, "03-locked-chat-390-dark.png"));
  check("nothing but the stub's two routes was asked for", stack.stub.unknown.length === 0, stack.stub.unknown);
  say(`     stub model requests: ${stack.stub.log.length} (POST /v1/messages and count_tokens only; the namespace has no other network)`);
} catch (error) {
  check("the run finished", false, String(error instanceof Error ? error.stack : error));
} finally {
  await stack.stop();
  if (values.state === undefined) removeRoot(root);
}
if (defect !== null) say(defect);
say(failed === 0 ? "PASS" : `FAIL (${failed})`);
process.exit(failed === 0 ? 0 : 1);
