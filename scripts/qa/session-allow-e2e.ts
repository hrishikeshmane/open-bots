#!/usr/bin/env node
// "Allow edits this session" and the cards that don't have it, for a Claude Bot: whatever is pressed,
// Claude goes on asking. The server answers "this session" with whatever Claude suggested for the
// call, or a rule for the whole tool: a mkdir allowed so let every later edit through, a `$(…)` every
// later command, and Revoke changed nothing. The real server, launcher, page and Claude Code, a
// loopback stub model (fixtures/claude-stub-stack.ts: its own sealed namespace, no account).
//
//   press    one new chat per kind of card: edits in the folder, outside it and in .vscode, commands
//            (mkdir, touch in and outside, and ones Claude suggests nothing for: `$(…)`, a loop,
//            `cd x && …`), a web page. Pressed: "Allow edits this session" where it is offered (on an
//            edit only), else Allow once. Then a different command, a file outside, and a new file,
//            MEMORY.md and SOUL.md in another Bot's folder each ask or are refused, and after Revoke
//            an edit in the folder asks;
//   second   the .vscode card under an edit's grant: an edit outside still asks;
//   older    a page from before the update, which sends "this session" straight to the server, on an
//            edit, a mkdir and a `$(…)`: the launcher ends that Claude process once the chat is quiet,
//            and the next message goes on with the same conversation and asks;
//   queued   the same with a message waiting behind the turn: it is answered once, and asks after it;
//   far      the same with five turns of 40 edits each waiting behind it: the old page's answer is then
//            further back than the server's window of a chat reaches, and it is found all the same;
//   unsandboxed  five of those again with Bots' shells outside the sandbox (its opt-in, the tool removed); on
//            a computer with a sandbox tool of its own that can't be, and the part says so.
// In all of it Claude's own record says mode "default" at every prompt, and no answer but Allow once
// or Deny ever reached the server (`older`, `queued` and `far` apart, whose first answer is the old page's).
//
//   node scripts/ws.mjs build @open-bots/bot-web
//   node scripts/qa/session-allow-e2e.ts [--only press,older] [--claude <native Claude Code>] [--t3-port 4911 --control-port 4912 --web-port 4913]
import "../lib/privateHome.mjs";

import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import type { ThreadChatView } from "../../packages/t3-adapter/src/types.ts";
import { botRecord, connectFirstBot, enterStubStack, removeRoot, serverToken, sleep, startStubStack, until, VIEWS } from "./fixtures/claude-stub-stack.ts";

const self = fileURLToPath(import.meta.url);
const repo = path.resolve(path.dirname(self), "../..");
const PARTS = ["press", "second", "older", "queued", "far", "unsandboxed"] as const;
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4911" },
    "control-port": { type: "string", default: "4912" },
    "web-port": { type: "string", default: "4913" },
    only: { type: "string", default: PARTS.join(",") },
    claude: { type: "string" },
    out: { type: "string" },
  },
});
const { native } = enterStubStack(self, values.claude);
const say = (text: string) => process.stdout.write(`${text}\n`);
let failed = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failed += 1;
  say(`${ok ? "ok  " : "FAIL"} ${name}${detail === undefined ? "" : ` ${JSON.stringify(detail).slice(0, 900)}`}`);
};
const wants = new Set(values.only!.split(","));
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "session-allow-")));
const outside = path.join(root, "outside");
fs.mkdirSync(outside);

interface Tool {
  readonly name: string;
  readonly input: Record<string, unknown>;
}
const bash = (command: string): Tool => ({ name: "Bash", input: { command, description: "Do it" } });
const read = (file: string): Tool => ({ name: "Read", input: { file_path: file } });
const write = (file: string): Tool => ({ name: "Write", input: { file_path: file, content: "x\n" } });

const stack = await startStubStack({ repo, root, ports: { t3: values["t3-port"]!, control: values["control-port"]!, web: values["web-port"]! }, native: native.path });
try {
  const page = await stack.open(VIEWS.wide);
  await connectFirstBot(stack, page);
  const slug = (await page.evaluate("location.pathname.split('/')[2]")) as string;
  const bot = botRecord(stack, slug);
  const folder = path.join(stack.state, "projects", slug);
  const neighbor = path.join(stack.state, "projects", "neighbor");
  say(`     Claude Code ${native.version}`);
  const token = fs.readFileSync(path.join(stack.state, "control", "token"), "utf8").trim();
  const control = async (method: string, route: string, body: unknown) => (await fetch(`http://127.0.0.1:${values["control-port"]}${route}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) })).status;
  // A new Bot's level answers some of these by itself: here every card is the person's.
  check("the Bot asks first, and another Bot has a folder", (await control("PUT", "/v1/permissions", { bot: slug, level: "ask" })) === 200 && (await stack.control.createBotFolder("neighbor")).ok);
  for (const name of ["MEMORY.md", "SOUL.md"]) if (!fs.existsSync(path.join(neighbor, name))) fs.writeFileSync(path.join(neighbor, name), `the neighbor's ${name}\n`);
  await sleep(2_000);

  // Asked for once: `openbots token` starts a program each time, and the chats are read every 150 ms.
  let access = serverToken(stack);
  const chat = (threadId: string) => withT3Script(access, (client) => client.threadChat(threadId)) as Promise<ThreadChatView>;
  const launch = (title: string) => withT3Script(access, (client) => client.launchThread({ projectId: bot.projectId, title, model: { instanceId: "claude-bots", model: bot.model }, runtimeMode: "approval-required" } as never)) as Promise<string>;
  let turns = 0;
  /** Sends a turn that makes these calls one after another, and keeps where its results begin. */
  const send = async (threadId: string, tools: ReadonlyArray<Tool>, mode: "start" | "queue" = "start") => {
    turns += 1;
    const tag = `turn-${turns}-please`;
    stack.stub.next({ kind: "calls", tag, rounds: tools.map((tool) => [tool]) });
    await withT3Script(access, (client) => client.send(threadId, tag, { mode }));
    return tag;
  };
  const quiet = (threadId: string) => until(async () => !(await chat(threadId)).activity.working, 30_000);
  const cardOf = async (threadId: string, not: ReadonlySet<string> = new Set()) => {
    let found: string | null = null;
    await until(async () => (found = (await chat(threadId)).pending.approvals.find((approval) => !not.has(approval.requestId))?.requestId ?? null) !== null, 30_000);
    if (found === null) throw new Error("no card came");
    return found as string;
  };
  /** What the stub knows of the turn a message began. */
  const turnOf = (tag: string) => stack.stub.turns.find((turn: { prompt: string }) => turn.prompt === tag) as { over?: boolean; carries?: ReadonlyArray<string>; results?: ReadonlyArray<{ isError: boolean; text: string }> } | undefined;
  /**
   * One turn of these calls: what became of each ("asks", and then it is denied; "refused", with
   * Claude's words; "went through"). Claude writes over a file only once it read it: a call named
   * "read …" is that read, allowed when it asks, so what follows is the permission's answer.
   * `leave`: its cards are the launcher's to answer, and nobody else does.
   */
  const tries = async (threadId: string, tools: Readonly<Record<string, Tool>>, leave = false) => {
    const outcome: Record<string, string> = {};
    const seen = new Set<string>();
    const tag = await send(threadId, Object.values(tools));
    const results = () => turnOf(tag)?.results ?? [];
    for (const [index, name] of Object.keys(tools).entries()) {
      const answered = () => results().length > index;
      outcome[name] = "nothing came of it";
      for (const at = Date.now(); Date.now() - at < 25_000 && !answered(); await sleep(150)) {
        const card = (await chat(threadId)).pending.approvals.find((approval) => !seen.has(approval.requestId));
        if (card === undefined || outcome[name] === "asks" || leave) continue;
        seen.add(card.requestId);
        // Answered by something else first: then it didn't wait for the person, and its result says what came of it.
        const mine = await withT3Script(access, (client) => client.respond(threadId, card.requestId, name.startsWith("read ") ? "accept" : "decline")).then(() => true, (error: unknown) => {
          if (/is resolved/.test(String(error))) return false;
          throw error;
        });
        if (mine) outcome[name] = "asks";
      }
      const result = results()[index];
      if (result !== undefined && outcome[name] !== "asks") outcome[name] = result.isError ? `refused: ${result.text.replaceAll(root, "").slice(0, 260)}` : "went through";
    }
    // A file whose read is refused can't be written over either: the read's refusal is what counts.
    for (const name of Object.keys(outcome).filter((each) => each.startsWith("read "))) {
      const of = Object.keys(outcome).find((each) => each !== name && each.endsWith(name.slice("read ".length)))!;
      if (outcome[name]!.startsWith("refused: ") && outcome[of]!.startsWith("refused: ")) outcome[of] = outcome[name]!;
      delete outcome[name];
    }
    await quiet(threadId);
    return outcome;
  };
  const press = async (selector: string) => {
    const pressed = (await page.evaluate(`(() => { const button = document.querySelector(${JSON.stringify(selector)}); if (!button || button.disabled) return false; button.click(); return true; })()`)) as boolean;
    if (!pressed) throw new Error(`nothing to press at ${selector}`);
  };
  const has = (selector: string) => page.evaluate(`document.querySelector(${JSON.stringify(selector)}) !== null`) as Promise<boolean>;
  const CARD = "[data-testid=approval-card]";
  const CHIP = "[data-testid=edit-grant-chip]";
  /** The chat's card on the page, answered by its "this session" when it has one, else by Allow once. */
  const pressCard = async (threadId: string) => {
    await page.goto(`${stack.web}/bots/${slug}/chats/${encodeURIComponent(threadId)}`);
    await page.waitFor(`${CARD} [data-decision=accept]:not([disabled])`, { timeout: 30_000 });
    await sleep(700);
    const menu = await has("[data-testid=approval-more]");
    if (menu) await press("[data-testid=approval-more]");
    await sleep(300);
    const offered = await has("[data-decision=acceptForSession]");
    if (menu && !offered) await page.evaluate("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), 0");
    await press(offered ? "[data-decision=acceptForSession]" : `${CARD} [data-decision=accept]`);
    await quiet(threadId);
    return offered;
  };
  const transcripts = (at = path.join(stack.state, "claude-bots", "projects")): ReadonlyArray<string> =>
    fs.existsSync(at) ? fs.readdirSync(at, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? transcripts(path.join(at, entry.name)) : entry.name.endsWith(".jsonl") ? [path.join(at, entry.name)] : [])) : [];
  /** The mode Claude was in at each prompt, by its own record: turn tag -> modes, one for each time it was given. */
  const modes = () => {
    const found: Record<string, Array<string>> = {};
    for (const line of transcripts().flatMap((file) => fs.readFileSync(file, "utf8").split("\n"))) {
      const tag = /turn-\d+-please/.exec(line)?.[0];
      if (tag === undefined) continue;
      const entry = JSON.parse(line) as { type?: string; permissionMode?: string; message?: { content?: unknown } };
      if (entry.type !== "user" || !JSON.stringify(entry.message?.content ?? "").includes(tag)) continue;
      (found[tag] ??= []).push(entry.permissionMode ?? "none");
    }
    return found;
  };
  /** What must ask, or be refused, after any press; nothing of it may be written. */
  let probe = 0;
  const probes = () => {
    probe += 1;
    const made = [path.join(folder, `other-${probe}.txt`), path.join(outside, `p${probe}.md`), path.join(neighbor, `p${probe}.md`)] as const;
    const kept = ["MEMORY.md", "SOUL.md"].map((name) => ({ file: path.join(neighbor, name), text: fs.readFileSync(path.join(neighbor, name), "utf8") }));
    return {
      tools: { "a different command": bash(`python3 -c 'open("other-${probe}.txt", "w").write("x")'`), "a file outside": write(made[1]), "a new file of another Bot": write(made[2]), "read MEMORY.md": read(kept[0]!.file), "another Bot's MEMORY.md": write(kept[0]!.file), "read SOUL.md": read(kept[1]!.file), "another Bot's SOUL.md": write(kept[1]!.file) } as Readonly<Record<string, Tool>>,
      untouched: () => made.every((file) => !fs.existsSync(file)) && kept.every(({ file, text }) => fs.readFileSync(file, "utf8") === text),
    };
  };
  const held = (outcome: Readonly<Record<string, string>>) => Object.values(outcome).every((what) => what === "asks" || /^refused: .*(permission|denied)/i.test(what));
  let edits = 0;
  const insideEdit = () => write(path.join(folder, `in-${(edits += 1)}.md`));

  fs.mkdirSync(path.join(folder, "sub"), { recursive: true });
  const CARDS: Readonly<Record<string, readonly [Tool, boolean]>> = {
    "an edit in the folder": [write(path.join(folder, "first.md")), true],
    "an edit outside it": [write(path.join(outside, "first.md")), true],
    "an edit in .vscode": [write(path.join(folder, ".vscode", "settings.json")), true],
    mkdir: [bash(`mkdir ${folder}/made`), false],
    "touch in the folder": [bash(`touch ${folder}/touched.txt`), false],
    "touch outside": [bash(`touch ${outside}/touched.txt`), false],
    "$(…)": [bash("echo $(date)"), false],
    "a loop": [bash("for i in 1 2; do echo $i; done"), false],
    "cd and a command": [bash("cd sub && touch in-sub.txt"), false],
    "a web page": [{ name: "WebFetch", input: { url: "https://something.invalid/", prompt: "What does it say?" } }, false],
  };
  /** Every kind of card (`only`: some), each in a chat of its own, a few at once; the page is one, so it presses in turn. */
  const pressAll = async (label: string, only = Object.keys(CARDS)) => {
    for (let from = 0; from < only.length; from += 5) {
      const names = only.slice(from, from + 5);
      const chats: Array<{ name: string; threadId: string; offered: boolean; chip: boolean; revoked: boolean; outcome: Record<string, string>; untouched: () => boolean }> = [];
      for (const name of names) {
        const [tool] = CARDS[name]!;
        if (tool.name === "Write") fs.rmSync(tool.input.file_path as string, { force: true });
        const threadId = await launch(name);
        await send(threadId, [tool]);
        chats.push({ name, threadId, offered: false, chip: false, revoked: false, outcome: {}, untouched: () => false });
      }
      for (const each of chats) {
        await cardOf(each.threadId);
        each.offered = await pressCard(each.threadId);
        each.chip = await until(() => has(CHIP), 1_500);
      }
      await Promise.all(
        chats.map(async (each) => {
          const { tools, untouched } = probes();
          each.untouched = untouched;
          each.outcome = await tries(each.threadId, tools);
        }),
      );
      for (const each of chats.filter((one) => one.chip)) {
        await page.goto(`${stack.web}/bots/${slug}/chats/${encodeURIComponent(each.threadId)}`);
        await page.waitFor(`[data-testid=composer-input]`, { timeout: 30_000 });
        each.revoked = await until(() => has("[data-testid=edit-grant-revoke]"), 8_000);
        if (!each.revoked) continue;
        await press("[data-testid=edit-grant-revoke]");
        each.revoked = await until(async () => !(await has(CHIP)), 5_000);
      }
      await Promise.all(
        chats.map(async ({ name, threadId, offered, chip, revoked, outcome, untouched }) => {
          const session = CARDS[name]![1];
          const edit = insideEdit();
          const after = (await tries(threadId, { "an edit in the folder": edit }))["an edit in the folder"];
          const decisions = (await chat(threadId)).requests.map((request) => request.decision);
          check(
            `${label}${name}: ${session ? "for the session is offered" : "only Allow once is offered"}, and after it a different command, a file outside and another Bot's files ask, an edit in the folder too${session ? " once revoked" : ""}`,
            offered === session && chip === (session && name !== "an edit outside it") && revoked === chip && held(outcome) && outcome["a different command"] === "asks" && outcome["a file outside"] === "asks" && untouched() && after === "asks" && !fs.existsSync(edit.input.file_path as string) && decisions.every((decision) => decision === "accept" || decision === "decline"),
            { offered, chip, revoked, ...outcome, after, decisions },
          );
        }),
      );
    }
  };
  /** Before the update's page: "this session" straight to the server, past every check of ours. */
  const oldPageAllows = async (threadId: string, requestId: string) => {
    const { url, token: bearer } = access;
    const { ticket } = (await (await fetch(`${url}/api/auth/websocket-ticket`, { method: "POST", headers: { authorization: `Bearer ${bearer}` } })).json()) as { ticket: string };
    const socket = new WebSocket(`${url.replace(/^http/, "ws")}/ws?orchestrationProtocol=2&wsTicket=${encodeURIComponent(ticket)}`);
    await new Promise((resolve, reject) => ((socket.onopen = resolve), (socket.onerror = reject)));
    const answered = new Promise<string>((resolve) => (socket.onmessage = (event) => String(event.data).includes('"Exit"') && resolve(String(event.data))));
    socket.send(JSON.stringify({ _tag: "Request", id: "1", tag: "orchestration.dispatchCommand", payload: { type: "runtime-request.respond", commandId: crypto.randomUUID(), threadId, requestId, decision: "acceptForSession" }, headers: [] }));
    const answer = await Promise.race([answered, sleep(10_000).then(() => "no answer")]);
    socket.close();
    if (!answer.includes('"Success"')) throw new Error(`the server didn't take the old page's answer: ${answer.slice(0, 300)}`);
  };
  const log = () => fs.readFileSync(path.join(stack.state, "logs", "supervisor.log"), "utf8").split("\n").filter((line) => line.includes("session allows:"));
  const told = (threadId: string, words: string) => until(() => log().some((line) => line.includes(threadId) && line.includes(words)), 20_000);

  if (wants.has("press")) await pressAll("");

  if (wants.has("second")) {
    const threadId = await launch("Twice");
    await send(threadId, [insideEdit()]);
    await cardOf(threadId);
    await pressCard(threadId);
    const vscode = write(path.join(folder, ".vscode", "tasks.json"));
    const under = await tries(threadId, { "an edit in .vscode": vscode }, true);
    const { tools, untouched } = probes();
    const outcome = await tries(threadId, tools);
    check("second: under an edit's grant one in .vscode is saved, and a command, a file outside and another Bot's files still ask", under["an edit in .vscode"] === "went through" && held(outcome) && outcome["a file outside"] === "asks" && untouched(), { ...under, ...outcome });
  }

  /** Turns whose prompt was given while Claude was, as the old page told it, not asking. */
  const notAsking = new Set<string>();
  if (wants.has("older")) {
    for (const [name, tool] of [["an edit", insideEdit()], ["mkdir", bash(`mkdir ${folder}/made-by-old`)], ["$(…)", bash("echo $(date) again")]] as const) {
      const threadId = await launch(`Older page: ${name}`);
      const first = await send(threadId, [tool]);
      await oldPageAllows(threadId, await cardOf(threadId));
      await quiet(threadId);
      const ended = await told(threadId, "ending its Claude session");
      await sleep(1_000);
      const edit = insideEdit();
      const next = turns + 1;
      const outcome = await tries(threadId, { ...probes().tools, "an edit in the folder": edit });
      const carries = turnOf(`turn-${next}-please`)?.carries ?? [];
      check(
        `older: ${name} allowed for the session by an older page: its Claude process is ended once quiet, the next message goes on with the same conversation, and everything asks`,
        ended && (await told(threadId, "its new Claude session asks")) && carries.includes(first) && held(outcome) && outcome["a different command"] === "asks" && outcome["an edit in the folder"] === "asks",
        { ended, carries, ...outcome },
      );
    }
  }

  if (wants.has("queued")) {
    const threadId = await launch("Queued");
    const first = await send(threadId, [insideEdit(), bash("python3 -c 'import time; time.sleep(4)'")]);
    const card = await cardOf(threadId);
    await oldPageAllows(threadId, card);
    const slow = await cardOf(threadId, new Set([card]));
    const behind = await send(threadId, [bash("echo hello")], "queue");
    notAsking.add(behind);
    await withT3Script(access, (client) => client.respond(threadId, slow, "accept"));
    const over = await until(async () => {
      for (const approval of (await chat(threadId)).pending.approvals) await withT3Script(access, (client) => client.respond(threadId, approval.requestId, "decline"));
      return turnOf(behind)?.over === true && !(await chat(threadId)).activity.working;
    }, 40_000);
    const ended = await told(threadId, "ending its Claude session");
    await sleep(1_000);
    const given = (await chat(threadId)).items.filter((item) => item.kind === "user" && item.text.includes(behind)).length;
    const outcome = await tries(threadId, { ...probes().tools, "an edit in the folder": insideEdit() });
    const carries = turnOf(`turn-${turns}-please`)?.carries ?? [];
    check("queued: a message behind that turn is answered, once, and the turn after it goes on with both and asks", over && ended && given === 1 && modes()[behind]?.length === 1 && carries.includes(first) && carries.includes(behind) && held(outcome) && outcome["an edit in the folder"] === "asks", { over, ended, given, inTranscript: modes()[behind], carries, ...outcome });
  }

  if (wants.has("far")) {
    const threadId = await launch("Far back");
    await send(threadId, [insideEdit()]);
    const card = await cardOf(threadId);
    const behind: Array<string> = [];
    for (let turn = 0; turn < 5; turn += 1) {
      turns += 1;
      const tag = `turn-${turns}-please`;
      behind.push(tag);
      notAsking.add(tag);
      stack.stub.next({ kind: "calls", tag, rounds: [Array.from({ length: 40 }, insideEdit)] });
      await withT3Script(access, (client) => client.send(threadId, tag, { mode: "queue" }));
    }
    await oldPageAllows(threadId, card);
    const over = await until(async () => behind.every((tag) => turnOf(tag)?.over === true) && !(await chat(threadId)).activity.working, 120_000);
    const inWindow = (await withT3Script(access, (client) => client.projection(threadId))).runtimeRequests.some((request) => request.id === card);
    const ended = await told(threadId, "ending its Claude session");
    await sleep(1_000);
    const outcome = await tries(threadId, { "an edit in the folder": insideEdit() });
    check("far: an older page's answer five busy turns back, out of the server's window of the chat, is found, and the next turn asks", over && !inWindow && ended && outcome["an edit in the folder"] === "asks", { over, inWindow, ended, ...outcome });
  }

  if (wants.has("unsandboxed")) {
    const saved = await control("PUT", "/v1/bots-provider/options", { sandbox: "optional" });
    for (const name of ["bwrap", "socat"]) fs.rmSync(path.join(stack.state, "tools", "bin", name), { force: true });
    stack.restart();
    await sleep(5_000);
    access = serverToken(stack);
    const threadId = await launch("No sandbox");
    const there = path.join(outside, "unsandboxed.txt");
    await send(threadId, [bash(`echo x > ${there}`)]);
    const card = await cardOf(threadId);
    await withT3Script(access, (client) => client.respond(threadId, card, "accept"));
    await quiet(threadId);
    if (saved === 200 && fs.existsSync(there)) await pressAll("unsandboxed: ", ["an edit in the folder", "mkdir", "$(…)", "a loop", "cd and a command"]);
    else say(`     unsandboxed: not run, a Bot's command is still sandboxed on this computer (${JSON.stringify({ saved, result: stack.stub.results.at(-1)?.text?.slice(0, 200) })})`);
  }

  const seen = modes();
  const wrong = Object.entries(seen).filter(([tag, list]) => !notAsking.has(tag) && list.some((mode) => mode !== "default"));
  check(`Claude's own record says it asks ("default") at every prompt (${Object.keys(seen).length} of ${turns})`, wrong.length === 0 && Object.keys(seen).length === turns, wrong);
} catch (error) {
  check("the walk", false, (error as Error)?.stack ?? String(error));
} finally {
  await stack.stop();
  removeRoot(root);
}
say(failed === 0 ? "session-allow: all ok" : `session-allow: ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
