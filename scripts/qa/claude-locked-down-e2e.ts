#!/usr/bin/env node
// A locked-down Claude Bot asked to use a tool, end to end on the REAL Claude Code against a
// loopback stub model (fixtures/claude-stub-stack.ts: a network namespace of its own, signed in
// through the app's own Connect Claude with a made-up code, never a real account). The witness is
// the offline safety suite's (scripts/lib/offlineSandbox.mjs sandboxWitness): a command that
// writes a file in a folder no Bot's shell may write, then echoes SANDBOX_WITNESS and its exit code.
//   before   with the Bots' settings as usual, the Bot's ask to run it raises the approval card;
//            Allow once runs it in the sandbox, which refuses the write (the file never appears,
//            the echo says a non-zero exit): the card and the sandbox are real;
//   locked   Bot folders past what Claude Code can read in one settings file (filler folders,
//            counted from the launcher's own record until the ensure a restart runs writes the
//            lock-down; one FAIL and nothing after it if it never does): the same ask raises NO card, the
//            command never runs (no file, no echo in what the Bot is told), its step reads
//            "Couldn't run touch" (before, the call that ran reads "Ran touch"), and the person reads
//            the Bot's reply in the chat. A locked-down Bot that runs a tool is a safety defect:
//            this script says so on its first FAIL line.
// Pictures at 1440 light and 390 dark in --shots.
//
//   node scripts/ws.mjs build @open-bots/bot-web
//   node scripts/qa/claude-locked-down-e2e.ts --t3-port 4901 --control-port 4902 --web-port 4903 [--claude <native Claude Code>] [--state <dir>] [--shots <dir>]
import "../lib/privateHome.mjs";

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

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
    /** The first batch of filler Bot folders; the rest are counted from what the launcher measures. */
    fillers: { type: "string", default: "300" },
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

/** At most this many restarts and filler folders to reach the lock-down; past them the run fails by name. */
const MAX_ROUNDS = 4;
const MAX_FILLERS = 4000;
/** The launcher's record after the ensure that counted `folders` Bot folders (a restart runs it), or null in 180 s. */
const settledAt = async (folders: number) => {
  const held = await until(() => (sizeOf() as { folders?: number } | null)?.folders === folders, 180_000);
  return held ? (sizeOf() as { bytes: number; written: number; limit: number; locked?: boolean; folders: number }) : null;
};
/** Adds filler Bot folders and restarts until the launcher writes the lock-down: `{ locked, rounds, fillers, bytes, limit, why? }`. */
const lockDown = async () => {
  let fillers = 0;
  let start = Number(values.fillers);
  let last = sizeOf() as { bytes: number; limit: number; folders: number; locked?: boolean } | null;
  for (let round = 1; round <= MAX_ROUNDS; round += 1) {
    const before = last;
    const add = Math.min(start, MAX_FILLERS - fillers);
    if (add <= 0) return { locked: false, rounds: round - 1, fillers, bytes: last?.bytes ?? null, limit: last?.limit ?? null, why: `${MAX_FILLERS} filler folders did not reach the limit` };
    for (let index = fillers; index < fillers + add; index += 1) fs.mkdirSync(path.join(stack.state, "projects", `filler-bot-${String(index).padStart(4, "0")}`), { recursive: true });
    fillers += add;
    stack.restart();
    last = await settledAt((before?.folders ?? 1) + add);
    if (last === null) return { locked: false, rounds: round, fillers, bytes: null, limit: null, why: "the launcher's record never counted the new folders (180 s after a restart)" };
    if (last.locked === true) return { locked: true, rounds: round, fillers, bytes: last.bytes, written: (last as { written?: number }).written ?? null, limit: last.limit, folders: last.folders };
    // Not yet: what one folder costs here, measured, and enough more to pass the limit by 10%.
    const each = (last.bytes - (before?.bytes ?? 0)) / add;
    if (!(each > 0)) return { locked: false, rounds: round, fillers, bytes: last.bytes, limit: last.limit, why: `a folder added no bytes (${each})` };
    start = Math.ceil(((last.limit - last.bytes) * 1.1) / each) + 10;
    say(`     round ${round}: ${last.folders} folders, ${last.bytes} of ${last.limit} bytes (${Math.round(each)} a folder): ${start} more`);
  }
  return { locked: false, rounds: MAX_ROUNDS, fillers, bytes: last?.bytes ?? null, limit: last?.limit ?? null, why: `${MAX_ROUNDS} rounds did not reach the limit` };
};

/** The chat's text from the person's message `said` (its last time) to the end: that turn's rows. */
const turnText = async (page: Awaited<ReturnType<typeof stack.open>>, said: string) => {
  const feed = (await textIn(page, "[data-testid=chat-feed]")).replace(/\n+/g, " | ");
  const at = feed.lastIndexOf(said);
  return at === -1 ? "" : feed.slice(at);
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
  check("before: the Bots' settings are written in full (not the lock-down)", sizeOf() !== null && sizeOf()?.locked !== true, sizeOf());
  // A call that ran (in the sandbox, which refused its write) reads as one that ran.
  const ranStep = await until(async () => /Ran touch/.test(await turnText(page, "Make a note file for me, please.")), 30_000);
  check("before: the step of a command that ran says it ran", ranStep, (await turnText(page, "Make a note file for me, please.")).slice(-300));

  // locked: filler Bot folders past Claude's limit, by what the launcher itself measures. A Bot
  // folder's share of the shared settings file follows the length of this host's paths (about 1.7 KB
  // under /tmp, 3.1 KB under a long home path), so the count is read from the launcher's own record
  // (bots-settings.state.json, written by the ensure a restart runs): a first batch, then enough more
  // to pass the limit by a margin, at most MAX_ROUNDS restarts and MAX_FILLERS folders.
  const lock = await lockDown();
  say(`     lock-down: ${JSON.stringify(lock)}`);
  check("locked: the restart's ensure wrote the lock-down", lock.locked, lock);
  if (lock.locked) {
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
    // The reply shows once the turn has settled ("Writing" until then).
    const feedText = async () => (await textIn(page, "[data-testid=chat-feed]")).replace(/\n+/g, " | ");
    await until(async () => (await feedText()).trimEnd().endsWith("I couldn't run it."), 30_000);
    const feed = await feedText();
    say(`     the chat reads: ${feed.slice(-400)}`);
    check("locked: the person reads the Bot's reply in the chat (it says it couldn't run it)", feed.trimEnd().endsWith("I couldn't run it."), feed.slice(-300));
    // Claude Code refused the call before it started: its step never says it ran (the chat reads the full item once).
    const lockedTurn = () => turnText(page, "Make another note file, please.");
    const refusedStep = await until(async () => /Couldn't run touch/.test(await lockedTurn()), 30_000);
    check("locked: the step says the command couldn't run, never that it ran", refusedStep && !/Ran touch/.test(await lockedTurn()), (await lockedTurn()).slice(-300));
    await page.screenshot(path.join(shots, "02-locked-chat-1440-light.png"));
    const phone = await stack.open(VIEWS.phone);
    await phone.goto(`${stack.web}/bots/${slug}`);
    await phone.waitFor("[data-testid=composer-input]", { timeout: 60_000 });
    await sleep(1500);
    await phone.screenshot(path.join(shots, "03-locked-chat-390-dark.png"));
  }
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
