#!/usr/bin/env node
// A person allows a Claude Bot's edits in the app while another chat of the same Bot runs a command
// that swaps a folder for a link out of the Bot's folder and back. An Allow sent straight to the
// server is written at once, wherever the link leads just then. The real server, launcher, page and
// Claude Code, a loopback stub model (fixtures/claude-stub-stack.ts: its own sealed namespace, no
// account). What is owed, on the page:
//   once, always   the card says it waits and names the command; the file is saved after the command
//                  ended, in the Bot's folder;
//   session        a later edit's card says the same with nobody pressing anything, and is answered
//                  while two tabs show it; Revoke on one tab leaves the other's next edit asking;
//   deny           Deny works while the Allow waits: nothing is saved;
//   back           Take it back: nothing is saved, and the card stays;
//   stop           Stop the Bot's work ends the command, and the edit is saved then;
//   closed         a page that closes takes its Allow with it: nothing is saved, the card stays.
//
//   node scripts/ws.mjs build @open-bots/bot-web
//   node scripts/qa/held-edits-e2e.ts [--rounds 2] [--only once,deny] [--out DIR] [--claude <native Claude Code>] [--t3-port 4911 --control-port 4912 --web-port 4913]
import "../lib/privateHome.mjs";

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import type { ThreadChatView } from "../../packages/t3-adapter/src/types.ts";
import { botRecord, connectFirstBot, enterStubStack, removeRoot, serverToken, sleep, startStubStack, until, VIEWS, type Page } from "./fixtures/claude-stub-stack.ts";

const self = fileURLToPath(import.meta.url);
const repo = path.resolve(path.dirname(self), "../..");
const PARTS = ["once", "always", "session", "deny", "back", "stop", "closed"] as const;
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4911" },
    "control-port": { type: "string", default: "4912" },
    "web-port": { type: "string", default: "4913" },
    rounds: { type: "string", default: "2" },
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
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "held-edits-")));
const outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "held-edits-out-")));
const COMMAND = "python3 tidy.py";

const stack = await startStubStack({ repo, root, ports: { t3: values["t3-port"]!, control: values["control-port"]!, web: values["web-port"]! }, native: native.path });
try {
  const page = await stack.open(VIEWS.wide);
  await connectFirstBot(stack, page);
  const slug = (await page.evaluate("location.pathname.split('/')[2]")) as string;
  const bot = botRecord(stack, slug);
  const home = bot.homeThreadId;
  const folder = path.join(stack.state, "projects", slug);
  const chat = (threadId: string) => withT3Script(serverToken(stack), (client) => client.threadChat(threadId)) as Promise<ThreadChatView>;
  say(`     Claude Code ${native.version}`);
  // A new Bot's level answers these by itself: here every card is the person's.
  const token = fs.readFileSync(path.join(stack.state, "control", "token"), "utf8").trim();
  const level = await fetch(`http://127.0.0.1:${values["control-port"]}/v1/permissions`, { method: "PUT", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ bot: slug, level: "ask" }) });
  check("the Bot asks first", level.ok, level.status);
  await sleep(2_000);

  fs.mkdirSync(path.join(folder, "notes"), { recursive: true });
  // Swaps `notes` for a link outside and back for `seconds`, and writes down from when to when. `plain` leaves the folder be.
  fs.writeFileSync(
    path.join(folder, "tidy.py"),
    [
      "import os, time",
      'seconds, plain = open("tidy.txt").read().split()',
      "began = time.time()",
      'if not os.path.islink("aside"): os.symlink(chr(47) + "' + outside.slice(1) + '", "aside")',
      "while time.time() - began < float(seconds):",
      '    if plain == "swap": os.rename("notes", "kept"); os.rename("aside", "notes"); time.sleep(0.02); os.rename("notes", "aside"); os.rename("kept", "notes")',
      "    time.sleep(0.05)",
      'open("done.txt", "w").write("%f %f" % (began, time.time()))',
    ].join("\n"),
  );
  let turn = 0;
  const send = async (threadId: string, tool: { readonly name: string; readonly input: Record<string, unknown> }) => {
    turn += 1;
    const tag = `turn-${turn}-please`;
    stack.stub.next({ kind: "calls", tag, rounds: [[tool]] });
    await withT3Script(serverToken(stack), (client) => client.send(threadId, tag));
    return tag;
  };
  const cardIn = async (threadId: string) => {
    let id: string | null = null;
    await until(async () => (id = (await chat(threadId)).pending.approvals[0]?.requestId ?? null) !== null, 30_000);
    if (id === null) throw new Error("no card came");
    return id as string;
  };
  const ended = (tag: string, threadId: string) => until(async () => stack.stub.turns.find((entry: { prompt: string; over?: boolean }) => entry.prompt === tag)?.over === true && !(await chat(threadId)).activity.working, 60_000);
  const other = (await withT3Script(serverToken(stack), (client) => client.launchThread({ projectId: bot.projectId, title: "Tidy", model: { instanceId: "claude-bots", model: bot.model }, runtimeMode: "approval-required" } as never))) as string;

  /** The other chat's command, allowed and running. */
  const command = async (seconds: number, how: "swap" | "plain") => {
    fs.rmSync(path.join(folder, "done.txt"), { force: true });
    fs.writeFileSync(path.join(folder, "tidy.txt"), `${seconds} ${how}`);
    const tag = await send(other, { name: "Bash", input: { command: COMMAND, description: "Tidy the notes", timeout: 60_000 } });
    const card = await cardIn(other);
    return {
      tag,
      go: async () => {
        await withT3Script(serverToken(stack), (client) => client.respond(other, card, "accept"));
        await until(async () => (await chat(other)).items.some((item) => item.kind === "command" && item.status === "running"), 10_000);
      },
    };
  };
  let file = 0;
  /** An edit of a new file in `notes`, asked in the home chat and shown on the page. */
  const edit = async (on: Page | null = page) => {
    file += 1;
    const name = `n${file}.md`;
    const tag = await send(home, { name: "Write", input: { file_path: path.join(folder, "notes", name), content: "note\n" } });
    if (on !== null) {
      await on.waitFor("[data-testid=approval-card] [data-decision=accept]", { timeout: 30_000 });
      await sleep(700);
    }
    return { name, tag };
  };
  const has = (on: Page, selector: string) => on.evaluate(`document.querySelector(${JSON.stringify(selector)}) !== null`) as Promise<boolean>;
  const press = async (on: Page, selector: string) => {
    const pressed = (await on.evaluate(`(() => { const button = document.querySelector(${JSON.stringify(selector)}); if (!button || button.disabled) return false; button.click(); return true; })()`)) as boolean;
    if (!pressed) throw new Error(`nothing to press at ${selector}`);
  };
  const more = async (on: Page, selector: string) => {
    await press(on, "[data-testid=approval-more]");
    await on.waitFor(selector, { timeout: 5_000 });
    await press(on, selector);
  };
  const heldText = (on: Page) => on.evaluate("document.querySelector('[data-testid=held-edit]')?.innerText ?? null") as Promise<string | null>;
  const waits = (on: Page) => until(async () => (await heldText(on))?.includes("Waiting for a command to finish") === true, 8_000);
  /** Where the file is, and whether it was saved while the command ran. */
  const saved = (name: string) => {
    const inside = path.join(folder, "notes", name);
    const out = path.join(outside, name);
    const at = fs.existsSync(out) ? out : fs.existsSync(inside) ? inside : null;
    if (at === null) return { where: null, during: false };
    const [began, over] = fs.existsSync(path.join(folder, "done.txt")) ? fs.readFileSync(path.join(folder, "done.txt"), "utf8").split(" ").map(Number) : [0, Number.POSITIVE_INFINITY];
    const wrote = fs.statSync(at).mtimeMs / 1000;
    return { where: at === out ? "outside" : "inside", during: wrote > began! && wrote < over! };
  };

  const rounds = Number(values.rounds);
  for (const how of ["once", "always"] as const) {
    if (!wants.has(how)) continue;
    const seen = { waited: 0, named: 0, moved: 0, during: 0, outside: 0, inside: 0 };
    for (let round = 0; round < rounds; round += 1) {
      // A rule needs a plain path, so "Always allow" is pressed on a folder nothing swaps.
      const run = await command(3, how === "once" ? "swap" : "plain");
      const { name, tag } = await edit();
      if (how === "always") await until(async () => (await has(page, "[data-testid=approval-more]")) === true, 5_000);
      await run.go();
      if (how === "once") await press(page, "[data-testid=approval-card] [data-decision=accept]");
      else await more(page, "[data-testid=approval-always-allow]");
      if (await waits(page)) seen.waited += 1;
      if ((await page.evaluate("document.querySelector('[data-testid=held-edit-command]')?.innerText ?? null")) === COMMAND) seen.named += 1;
      // A link left where the card didn't say it: shown, and allowed again as it now reads.
      for (const from = Date.now(); Date.now() - from < 20_000 && (await chat(home)).pending.approvals.length > 0; await sleep(200)) {
        if (!(await has(page, "[data-held=moved]"))) continue;
        seen.moved += 1;
        await press(page, "[data-testid=approval-card] [data-decision=accept]");
      }
      await ended(tag, home);
      await ended(run.tag, other);
      const at = saved(name);
      if (at.during) seen.during += 1;
      if (at.where !== null) seen[at.where as "inside" | "outside"] += 1;
    }
    check(`${how}: the card said it waits, and named the command (${rounds})`, seen.waited === rounds && seen.named === rounds, seen);
    check(`${how}: nothing was saved while the command ran, all in the folder`, seen.during === 0 && seen.inside === rounds && seen.outside === 0);
  }

  if (wants.has("deny")) {
    // Long enough to be denied and read back before it ends, on a slow computer too.
    const run = await command(12, "plain");
    const { name, tag } = await edit();
    await run.go();
    await press(page, "[data-testid=approval-card] [data-decision=accept]");
    const waited = await waits(page);
    if (values.out) {
      fs.mkdirSync(values.out, { recursive: true });
      await sleep(500);
      await page.screenshot(path.join(values.out, `waits-${VIEWS.wide.name}.png`));
    }
    await press(page, "[data-testid=approval-card] [data-decision=decline]");
    await ended(tag, home);
    const early = !fs.existsSync(path.join(folder, "done.txt"));
    await ended(run.tag, other);
    await sleep(1_500);
    const at = saved(name);
    const why = at.where !== null ? "an edit was saved" : !early ? "the command had already ended" : !waited ? "the card didn't say it waits" : undefined;
    check("deny: works while the Allow waits, and nothing is saved then or later", why === undefined, why === undefined ? undefined : { why, ...at });
  }

  if (wants.has("back")) {
    const run = await command(4, "plain");
    const { name, tag } = await edit();
    await run.go();
    await press(page, "[data-testid=approval-card] [data-decision=accept]");
    await waits(page);
    await press(page, "[data-testid=held-edit-take-back]");
    await ended(run.tag, other);
    await sleep(1_500);
    check("back: nothing is saved after the command, and the card asks again", saved(name).where === null && (await has(page, "[data-testid=approval-card] [data-decision=accept]")) && (await heldText(page)) === null);
    await press(page, "[data-testid=approval-card] [data-decision=accept]");
    await ended(tag, home);
    check("back: allowed after that, it is saved", saved(name).where === "inside");
  }

  if (wants.has("stop")) {
    const run = await command(40, "plain");
    const { name, tag } = await edit();
    await run.go();
    await press(page, "[data-testid=approval-card] [data-decision=accept]");
    await page.waitFor("[data-testid=held-edit-stop]", { timeout: 8_000 });
    const from = Date.now();
    await press(page, "[data-testid=held-edit-stop]");
    await ended(tag, home);
    check("stop: the command ends and the edit is saved then", saved(name).where === "inside" && Date.now() - from < 20_000 && !fs.existsSync(path.join(folder, "done.txt")), Date.now() - from);
    await until(async () => !(await chat(other)).activity.working, 10_000);
  }

  if (wants.has("closed")) {
    const second = await stack.open(VIEWS.wide);
    await second.goto(`${stack.web}/bots/${slug}`);
    const run = await command(4, "plain");
    const { name, tag } = await edit(second);
    await run.go();
    await press(second, "[data-testid=approval-card] [data-decision=accept]");
    const waited = await waits(second);
    await second.close();
    await ended(run.tag, other);
    await sleep(2_500);
    const open = (await chat(home)).pending.approvals.length === 1;
    check("closed: the page's Allow went with it: nothing is saved and the card stays", waited && open && saved(name).where === null, { waited, open, ...saved(name) });
    await press(page, "[data-testid=approval-card] [data-decision=decline]");
    await ended(tag, home);
  }

  if (wants.has("session")) {
    const second = await stack.open(VIEWS.wide);
    await second.goto(`${stack.web}/bots/${slug}`);
    const first = await edit();
    await more(page, "[data-decision=acceptForSession]");
    await ended(first.tag, home);
    const chips = () => Promise.all([page, second].map((on) => has(on, "[data-testid=edit-grant-chip]")));
    check("session: both tabs say edits are allowed", await until(async () => (await chips()).every(Boolean), 8_000), await chips());
    const seen = { waited: 0, during: 0, inside: 0 };
    for (let round = 0; round < rounds; round += 1) {
      // Its card comes one to three seconds into the command, later in a tab behind another.
      const run = await command(8, "plain");
      await run.go();
      const { name, tag } = await edit(null);
      if ((await waits(page)) && (await waits(second))) seen.waited += 1;
      await ended(tag, home);
      await ended(run.tag, other);
      const at = saved(name);
      if (at.during) seen.during += 1;
      if (at.where === "inside") seen.inside += 1;
    }
    check(`session: later edits wait on both tabs with nobody pressing, and are saved after the command (${rounds})`, seen.waited === rounds && seen.during === 0 && seen.inside === rounds, seen);
    const quick = await edit(null);
    await ended(quick.tag, home);
    check("session: with no command one is saved without asking, and the feed says so", saved(quick.name).where === "inside" && (await until(async () => ((await page.evaluate("document.body.innerText")) as string).includes("Allowed (this session)"), 5_000)));
    await press(second, "[data-testid=edit-grant-revoke]");
    check("session: Revoke in one tab ends it in both", await until(async () => (await chips()).every((shown) => !shown), 8_000), await chips());
    const asks = await edit();
    check("session: the next edit asks", saved(asks.name).where === null && (await chat(home)).pending.approvals.length === 1);
    await press(page, "[data-testid=approval-card] [data-decision=decline]");
    await ended(asks.tag, home);
    await second.close();
  }
} catch (error) {
  check("the walk", false, (error as Error).stack);
} finally {
  await stack.stop();
  removeRoot(root);
  fs.rmSync(outside, { recursive: true, force: true });
}
say(failed === 0 ? "held-edits: all ok" : `held-edits: ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
