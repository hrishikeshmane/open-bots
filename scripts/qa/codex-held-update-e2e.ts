#!/usr/bin/env node
// A Codex Bot's reply and what writes its instance meanwhile, end to end: the real server, native
// Codex, a local stub for the model (no sign-in, no model call), a private throwaway stack. The server
// ends every turn of an instance it rewrites. A reply is held at the stub until the script lets it go,
// so nothing here depends on how long a reply takes. What is owed:
//   control  a turn's command runs, in the bubblewrap that is new enough;
//   hold     Codex moves to another folder while a reply runs (from the computer's own folder to
//            ~/.local/bin, where Codex's installer puts it), so the Bots' PATH gains a folder at its
//            end: the launcher says it is holding that and writes nothing. Settings offers Set up
//            meanwhile, and a person presses it: it says a Codex Bot is replying, and writes nothing
//            either. The reply finishes, then the launcher writes the PATH, once;
//   stop     the same again, and as the person presses, the bubblewrap Codex runs becomes one OpenBots
//            does not take (older than 0.12.0): the stop must not wait for the reply. Once Set up is
//            done the server's PATH is the stop's folder alone, and the reply is over; no turn after
//            it runs a command, and the old bubblewrap never starts for a Bot;
//   late     Set up is pressed just before that, and its answer from the launcher reaches the page only
//            after the launcher put the stop in: what Set up then writes is a PATH from before the
//            stop. A turn right after it runs nothing all the same, and the launcher's next look puts
//            the stop's folder alone back;
//   ends     each time a new enough one comes, a turn's command runs again.
//
//   node scripts/ws.mjs build @open-bots/bot-web      # the built web app, for Settings
//   node scripts/qa/codex-held-update-e2e.ts [--codex <native binary>] [--t3-port 4901 --control-port 4902 --web-port 4903] [--keep]
//
// Everything runs inside a sealed namespace (loopback only, the person's agent files covered:
// fixtures/offline-namespace.mjs), whose /usr/local/bin is this run's own: no sudo, nothing outside it
// changes. The old bubblewrap keeps a line for every start (who started it), then runs OpenBots' own
// build. About 5 minutes (the launcher looks every 30 s).
import "../lib/privateHome.mjs";

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { integrityOf } from "../../packages/bot-kit/src/domain/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import type { ThreadChatView } from "../../packages/t3-adapter/src/types.ts";
import { realHome } from "../lib/ownHome.mjs";
import { execCall, findNativeCodex, startResponsesStub } from "../lib/codexOffline.mjs";
import { launchChrome } from "./cdp.mjs";
import { allowCard } from "./fixtures/allowCard.ts";
import { serverEnvironment } from "./fixtures/claude-stub-stack.ts";
import { AGENT_DIRS, enterOfflineNamespace, sealOfflineNamespace } from "./fixtures/offline-namespace.mjs";
import { removeState } from "./removeState.mjs";

const self = fileURLToPath(import.meta.url);
const repo = path.resolve(path.dirname(self), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4901" },
    "control-port": { type: "string", default: "4902" },
    "web-port": { type: "string", default: "4903" },
    codex: { type: "string" },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["t3-port"], values["control-port"], values["web-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures += 1;
  const text = detail === undefined ? "" : typeof detail === "string" ? detail : (JSON.stringify(detail) ?? "");
  say(`${ok ? "PASS" : "FAIL"}  ${name}${text ? `  (${text.slice(0, 900)})` : ""}`);
};
/** Waits until `read` answers truthy; what it last answered. */
const until = async <A>(read: () => A | Promise<A>, ms: number, every = 100): Promise<A> => {
  const deadline = Date.now() + ms;
  let last = await read();
  while (!last && Date.now() < deadline) {
    await sleep(every);
    last = await read();
  }
  return last;
};

if (process.env.OPEN_BOTS_QA_OFFLINE_INSIDE !== "1") {
  if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");
  const native = findNativeCodex({ explicit: values.codex }) as { bin: string } | null;
  // The namespace covers the person's own agent folders: a Codex kept in one is not there to run.
  const covered = native !== null && AGENT_DIRS.some((name) => native.bin.startsWith(`${fs.realpathSync(realHome())}${path.sep}${name}${path.sep}`));
  const skip = native === null ? "no native Codex to run" : covered ? "the native Codex found is in the person's own .codex, which this run covers" : null;
  const entered =
    native === null || skip !== null
      ? { skip: `${skip}: pass --codex <a native Codex binary>, or name it in OPEN_BOTS_CODEX_NATIVE` }
      : (enterOfflineNamespace(self, { env: { OPEN_BOTS_QA_NATIVE_CODEX: native.bin, ...serverEnvironment() } }) as { skip: string });
  say(`SKIP ${entered.skip}`);
  process.exit(2);
}
sealOfflineNamespace();
const codex = process.env.OPEN_BOTS_QA_NATIVE_CODEX!;

const pinned = path.join(repo, "apps/openbots/sandbox-tools/linux-x64/bwrap");
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "obch-")));
const scratchHome = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "obchh-")));
for (const dir of [scratch, scratchHome]) fs.chmodSync(dir, 0o700);

// ---- the computer's own folder: node, Codex and bubblewrap in it (the namespace's, and reads as root's) ---
const system = "/usr/local/bin";
const place = (name: string, make: (file: string) => void) => {
  const next = path.join(system, `${name}.next`);
  fs.rmSync(next, { force: true });
  make(next);
  fs.renameSync(next, path.join(system, name));
};
place("node", (file) => fs.symlinkSync(process.execPath, file));
const installed = path.join(scratchHome, ".local", "bin");
fs.mkdirSync(installed, { recursive: true, mode: 0o755 });
/** Codex as npm puts it on the computer's own node ("system"), or as its own installer does ("home"). */
const codexIn = (where: "system" | "home") => {
  if (where === "home") {
    fs.symlinkSync(codex, path.join(installed, "codex"));
    fs.rmSync(path.join(system, "codex"));
  } else {
    place("codex", (file) => fs.symlinkSync(codex, file));
    fs.rmSync(path.join(installed, "codex"), { force: true });
  }
};
codexIn("system");
const starts = path.join(scratchHome, "old-starts.log");
fs.writeFileSync(starts, "");
const works = path.join(scratchHome, "old-bwrap");
fs.copyFileSync(pinned, works);
fs.chmodSync(works, 0o755);
const OLD = `#!/bin/sh\ncase "$1" in --version) echo "bubblewrap 0.9.0"; exit 0 ;; --help) ;; *) echo "$(date -u +%H:%M:%S.%3N) by $(tr '\\0' ' ' < /proc/$PPID/cmdline) :: $*" | tr '\\n' ' ' | cut -c1-600 >> '${starts}' ;; esac\nexec '${works}' "$@"\n`;
const bubblewrap = (what: "new" | "old") =>
  place("bwrap", (file) => {
    if (what === "new") fs.copyFileSync(pinned, file);
    else fs.writeFileSync(file, OLD);
    fs.chmodSync(file, 0o755);
  });
/**
 * Every start of the old one but the launcher's own trial of the computer's bubblewrap for the Claude
 * Bots (control/bwrapTrialRunner.mjs: `/bin/sh` printing a line, no Bot's command), which it may
 * run on any bubblewrap it finds. What is left was started for a Bot.
 */
const oldStartLines = () => fs.readFileSync(starts, "utf8").split("\n").filter((line) => line !== "" && !/ by \S+ \S*\/control\/bwrapTrialRunner\.mjs /.test(line));
const oldStarts = () => oldStartLines().length;
bubblewrap("new");

// ---- the stub model: MARK-n asks for a command; HOLD-n is a reply that waits here until it is let go ------
type Body = { input?: ReadonlyArray<Record<string, unknown>> };
const reply = (text: string) => ({ type: "message", role: "assistant", content: [{ type: "output_text", text }] });
const usersOf = (body: Body) => (body.input ?? []).filter((item) => item.type === "message" && item.role === "user").map((item) => JSON.stringify(item.content ?? ""));
/** The newest message's own word: MARK-n or HOLD-n. */
const wordOf = (body: Body) => [...usersOf(body).join("\n").matchAll(/(MARK|HOLD)-\d+/g)].at(-1)?.[0] ?? null;
const printed = new Map<string, string>();
const respond = (body: Body) => {
  const word = wordOf(body);
  if (word === null || word.startsWith("HOLD")) return [reply(word === null ? "ok" : `done ${word}`)];
  const number = word.slice("MARK-".length);
  const item = (body.input ?? []).find((entry) => /call_output$/.test(String(entry.type)) && entry.call_id === `run_${number}`);
  if (item === undefined) return [execCall(`run_${number}`, `echo ran-$((${number}+1000))`)];
  printed.set(word, typeof item.output === "string" ? item.output : JSON.stringify(item.output));
  return [reply(`done ${word}`)];
};
const stub = await startResponsesStub({ turns: Array.from({ length: 500 }, () => respond) });
/** In front of the stub: a HOLD-n request waits here until `letGo` names it. */
const waiting = new Map<string, () => void>();
const gone = new Set<string>();
const letGo = (word: string) => {
  gone.add(word);
  waiting.get(word)?.();
};
const front = http.createServer((request, response) => {
  const chunks: Array<Buffer> = [];
  request.on("data", (chunk: Buffer) => chunks.push(chunk));
  request.on("end", async () => {
    const body = Buffer.concat(chunks);
    let word: string | null = null;
    try {
      word = wordOf(JSON.parse(body.toString("utf8")) as Body);
    } catch {
      // not a model request
    }
    if (word?.startsWith("HOLD") && !gone.has(word)) await new Promise<void>((resolve) => waiting.set(word, resolve));
    const onward = http.request({ host: "127.0.0.1", port: stub.port, method: request.method, path: request.url, headers: request.headers }, (answer) => {
      response.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(response);
    });
    onward.on("error", () => response.destroy());
    onward.end(body);
  });
});
await new Promise<void>((resolve) => front.listen(0, "127.0.0.1", resolve));

// ---- a private launcher and server -----------------------------------------------------------
const codexHome = path.join(scratch, "codex-bots");
fs.mkdirSync(codexHome, { mode: 0o700 });
fs.writeFileSync(path.join(codexHome, "config.toml"), `model_provider = "stub"\n\n[model_providers.stub]\nname = "stub"\nbase_url = "http://127.0.0.1:${(front.address() as { port: number }).port}/v1"\nwire_api = "responses"\nrequires_openai_auth = false\n`, { mode: 0o600 });
const runtimeDir = path.join(scratchHome, "run");
fs.mkdirSync(runtimeDir, { mode: 0o700 });
const env: Record<string, string | undefined> = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CLAUDE|ANTHROPIC|AWS|OPENAI|CODEX|OPEN_BOTS)_/.test(name)));
Object.assign(env, {
  HOME: scratchHome,
  XDG_RUNTIME_DIR: runtimeDir,
  PATH: [system, "/usr/bin", "/bin"].join(path.delimiter),
  // node in the computer's own folder: then a Codex found elsewhere is the last folder of the Bots' PATH.
  OPEN_BOTS_NODE: path.join(system, "node"),
  OPEN_BOTS_DEV: "1",
  OPEN_BOTS_DEV_DIR: scratch,
  OPEN_BOTS_CLAUDE_SETTINGS: path.join(scratchHome, "no-claude-settings.json"),
  OPEN_BOTS_SERVER_PORT: values["t3-port"],
  OPEN_BOTS_CONTROL_PORT: values["control-port"],
  OPEN_BOTS_WEB_PORT: values["web-port"],
  OPEN_BOTS_CACHE_DIR: process.env.OPEN_BOTS_CACHE_DIR,
  OPEN_BOTS_GLIBC_DIR: process.env.OPEN_BOTS_GLIBC_DIR,
  OPEN_BOTS_PATCHELF: process.env.OPEN_BOTS_PATCHELF,
});
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
let cached: { url: string; token: string } | null = null;
const t3 = () => (cached ??= { url: t3Url, token: (JSON.parse(openbots("token", "--json")) as { token: string }).token });
const heldPath = (): string | null | undefined => {
  try {
    const settings = JSON.parse(fs.readFileSync(path.join(scratch, "t3home", "userdata", "settings.json"), "utf8")) as { providerInstances?: Record<string, { environment?: Array<{ name: string; value?: string }> }> };
    return settings.providerInstances?.["codex-bots"]?.environment?.find((entry) => entry.name === "PATH")?.value ?? null;
  } catch {
    return undefined; // mid-write, or not there yet
  }
};
const stopDir = path.join(scratch, "control", "codex-stop");
/** The Bots' PATH for people: the run's own folders by name. */
const named = (value: string | null | undefined) => (value ?? "none").split(path.delimiter).map((dir) => (dir === stopDir ? "(stop)" : dir === installed ? "~/.local/bin" : dir)).join(":");
const iso = (ms: number) => (Number.isFinite(ms) ? new Date(ms).toISOString().slice(11, 23) : String(ms));
let chrome: Awaited<ReturnType<typeof launchChrome>> | null = null;

try {
  openbots("start", "--with-codex", "--port", values["t3-port"], "--control-port", values["control-port"], "--web-port", values["web-port"]);
  await until(() => heldPath() ?? null, 120_000, 500);
  const before = [stopDir, system].join(path.delimiter);
  check("setup: the server has the codex-bots instance, on the stop's folder and the computer's own", (heldPath() ?? "").startsWith(before) && !(heldPath() ?? "").includes(installed), named(heldPath()));
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const model = { instanceId: "codex-bots", model: "gpt-5.5" };

  const slug = "holder";
  const made = await control.createBotFolder(slug);
  if (!made.ok) throw new Error(made.error);
  const spec = { specVersion: 1, id: slug, version: "1.0.0", name: slug, description: "QA Bot made by script.", avatar: { shape: "squircle", color: "#e5484d" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa codex-held-update" } };
  const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot: made.value.path, title: slug }));
  const botJson = `${JSON.stringify(spec, null, 2)}\n`;
  await withT3Script(t3(), (client) => client.writeFile(made.value.path, "bot.json", botJson));
  const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: slug, model, runtimeMode: "approval-required" }));
  const state = { ...(botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot: made.value.path, homeThreadId: threadId, spec: spec as never, model, now: new Date().toISOString() })) as Record<string, unknown>), generated: { "bot.json": integrityOf(botJson) } };
  const saved = await control.putBotState(slug, state as never, { create: true });
  if (!saved.ok) throw new Error(saved.error);

  const chatNow = () => withT3Script(t3(), (client) => client.threadChat(threadId)) as Promise<ThreadChatView>;
  const gate = async (input: Parameters<typeof control.codexApprovalCheck>[0]) => {
    const result = await control.codexApprovalCheck(input);
    if (!result.ok) throw new Error(result.error);
    return result.value;
  };
  let serial = 100;
  const over = (chat: ThreadChatView) => !chat.activity.working && ["completed", "failed", "interrupted", "cancelled"].includes(chat.runs.at(-1)?.status ?? "");
  /** The run after `runs` of them, once it is over (its cards allowed as the app allows them), or null. */
  const ended = async (runs: number, ms: number) => {
    const answered = new Set<string>();
    return until(
      async () => {
        const chat = await chatNow();
        for (const approval of chat.pending.approvals) {
          if (answered.has(approval.requestId)) continue;
          answered.add(approval.requestId);
          await allowCard({ state: scratch, botId: slug, threadId, requestId: approval.requestId }, () => withT3Script({ ...t3(), codexApprovalCheck: gate as never }, (client) => client.respond(threadId, approval.requestId, "accept")));
        }
        return chat.runs.length > runs && over(chat) ? chat : null;
      },
      ms,
      400,
    );
  };
  /** A turn that asks for one command: whether it was tried and ran, and how often the old bubblewrap started. */
  const turn = async () => {
    const word = `MARK-${++serial}`;
    const from = oldStarts();
    const runs = (await chatNow()).runs.length;
    await withT3Script(t3(), (client) => client.send(threadId, `Please run it: ${word}`));
    const chat = await ended(runs, 75_000);
    return { tried: chat !== null || printed.has(word), ran: (printed.get(word) ?? "").includes(`ran-${serial + 1000}`), old: oldStarts() - from, run: chat?.runs.at(-1)?.status ?? "none", said: (printed.get(word) ?? JSON.stringify(chat?.items.filter((item) => item.kind === "error").at(-1) ?? null)).replace(/\s+/g, " ").slice(-200) };
  };
  type Turn = Awaited<ReturnType<typeof turn>>;
  const ran = (result: Turn) => result.ran && result.old === 0;
  const nothingRan = (result: Turn) => result.tried && !result.ran && result.old === 0;
  /** Starts a reply that waits at the stub; its word and how many runs there were before it. */
  const heldReply = async () => {
    const word = `HOLD-${++serial}`;
    const runs = (await chatNow()).runs.length;
    await withT3Script(t3(), (client) => client.send(threadId, `Take your time: ${word}`));
    if (!(await until(() => waiting.has(word), 60_000))) throw new Error(`the reply to ${word} never reached the model`);
    return { word, runs };
  };

  const log = path.join(scratch, "logs", "supervisor.log");
  const said = (from: number) => fs.readFileSync(log, "utf8").slice(from).split("\n").filter((line) => /providers: .*codex-bots/.test(line));
  const mark = () => fs.statSync(log).size;
  // Every PATH the server's settings file held for codex-bots, as it changed.
  const writes: Array<{ at: number; path: string | null }> = [];
  let last = heldPath();
  const watcher = setInterval(() => {
    const now = heldPath();
    if (now === undefined || now === last) return;
    last = now;
    writes.push({ at: Date.now(), path: now });
  }, 50);
  watcher.unref();
  const since = (from: number) => writes.filter((write) => write.at >= from);
  const shown = (list: ReadonlyArray<{ at: number; path: string | null }>) => list.map((write) => `${iso(write.at)} ${named(write.path)}`);

  // ---- Settings › Models and usage › Codex, in a browser ------------------------------------------
  chrome = await launchChrome({ args: ["--no-sandbox"] });
  const page = await chrome.newPage({ width: 1440, height: 900 });
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]))?.[0];
  if (!link) throw new Error("no pairing link");
  await page.goto(link);
  await page.waitFor("[data-testid=app-shell]", { timeout: 60_000 });
  const ROW = "[data-testid=check-codex-bots-instance]";
  const BUTTON = `${ROW} [data-testid=readiness-setup-codex-bots]`;
  const rowSays = () => page.evaluate(`document.querySelector(${JSON.stringify(ROW)})?.innerText.replace(/\\s+/g, " ") ?? ""`) as Promise<string>;
  const rowIs = () => page.evaluate(`document.querySelector(${JSON.stringify(ROW)})?.dataset.status ?? null`) as Promise<string | null>;
  /** Opens Codex's checks afresh; whether Set up is offered there within `ms`. */
  const setUpOffered = async (ms = 20_000) => {
    await page.goto("about:blank");
    await page.goto(`http://127.0.0.1:${values["web-port"]}/settings#codex`);
    await page.waitFor(ROW, { timeout: 30_000 });
    return until(async () => {
      if (await page.evaluate(`document.querySelector(${JSON.stringify(BUTTON)}) !== null`)) return true;
      // Its row opens on a press, once it has something to do.
      if ((await rowIs()) === "error" && (await page.evaluate(`document.querySelector(${JSON.stringify(`${ROW} [data-check-toggle]`)})?.getAttribute("aria-expanded") === "false"`))) await page.click(`${ROW} [data-check-toggle]`);
      return false;
    }, ms, 250);
  };

  const control1 = await turn();
  check("control: a turn's command runs, in the bubblewrap that is new enough", ran(control1), control1);

  // ---- hold ---------------------------------------------------------------------------------------
  const pathWas = heldPath()!;
  const appended = [pathWas, installed].join(path.delimiter);
  let logFrom = mark();
  const first = await heldReply();
  const firstFrom = Date.now();
  codexIn("home");
  const holding = await until(() => said(logFrom).find((line) => /holding the update of codex-bots/.test(line)), 45_000);
  say(`      hold: Codex moved ${iso(firstFrom)}; the launcher said ${JSON.stringify(said(logFrom))}`);
  check("hold: a look came while the reply ran, and said it holds the update", holding !== undefined, said(logFrom));
  check("hold: Settings offers Set up meanwhile", await setUpOffered(), await rowSays());
  await page.click(BUTTON);
  const words = await until(async () => /A Codex Bot is replying\. This updates by itself once it's done\./.test(await rowSays()), 20_000);
  check("hold: pressed, it says a Codex Bot is replying and that this updates by itself", words, await rowSays());
  const during = await chatNow();
  check("hold: nothing was written to the instance, by the launcher or by Set up, and the reply still runs", since(firstFrom).length === 0 && during.activity.working && !over(during), { writes: shown(since(firstFrom)), run: during.runs.at(-1)?.status });
  const letGoAt = Date.now();
  letGo(first.word);
  const finished = await ended(first.runs, 30_000);
  check("hold: the reply finished", finished?.runs.at(-1)?.status === "completed" && finished.items.some((item) => item.kind === "assistant" && item.text.includes(`done ${first.word}`)), finished?.runs.at(-1));
  await until(() => since(letGoAt).length > 0, 60_000);
  await until(() => said(logFrom).some((line) => /updated codex-bots/.test(line)), 20_000);
  check("hold: then the launcher wrote the PATH, once: the old one with Codex's new folder at its end", since(firstFrom).length === 1 && since(letGoAt)[0]?.path === appended && said(logFrom).filter((line) => /updated codex-bots/.test(line)).length === 1, { writes: shown(since(firstFrom)), said: said(logFrom) });
  const moved = await turn();
  check("hold: a turn after it runs its command, on Codex's new place", ran(moved), moved);

  // Codex back in the computer's own folder (a folder goes: written at the next look, no reply runs).
  const again = async () => {
    codexIn("system");
    await until(() => heldPath() === pathWas, 60_000);
    if (heldPath() !== pathWas) throw new Error(`the PATH never came back: ${named(heldPath())}`);
  };
  await again();

  // ---- stop: Set up is pressed as the bubblewrap turns old, a reply running ------------------------
  logFrom = mark();
  const second = await heldReply();
  codexIn("home");
  const held = await until(() => said(logFrom).find((line) => /holding the update of codex-bots/.test(line)), 45_000);
  const offered = await setUpOffered();
  const running = await chatNow();
  check("stop: a reply runs, the launcher holds an update for it, and Settings offers Set up", held !== undefined && offered && running.activity.working, { said: said(logFrom), row: await rowSays() });
  const stopFrom = Date.now();
  bubblewrap("old");
  await page.click(BUTTON);
  await until(async () => since(stopFrom).length > 0 && (await page.evaluate(`document.querySelector(${JSON.stringify(BUTTON)})?.disabled !== true`)), 25_000);
  const doneAt = Date.now();
  // The launcher's own look, had it come first, says so in its log once it has written.
  say(`      stop: pressed ${iso(stopFrom)}, done ${iso(doneAt)}; writes ${JSON.stringify(shown(since(stopFrom)))}; the launcher said ${JSON.stringify(said(logFrom))}`);
  check("stop: Set up did not leave it to the launcher: the server's PATH is the stop's folder alone once it is done", since(stopFrom)[0]?.path === stopDir && heldPath() === stopDir && fs.existsSync(path.join(stopDir, "codex")), { now: named(heldPath()), row: await rowSays() });
  check("stop: it never said this waits for the reply", !/A Codex Bot is replying/.test(await rowSays()), await rowSays());
  const cut = await ended(second.runs, 30_000);
  letGo(second.word);
  check("stop: the reply is over, ended by the stop", cut !== null && cut.runs.at(-1)?.status !== "completed", cut?.runs.at(-1) ?? "still running");
  const stopped = await turn();
  check("stop: a turn after it is tried, and nothing runs", nothingRan(stopped), stopped);
  // Past the launcher's next look (every 30 s): it leaves the stop as it is.
  const looksFrom = Date.now();
  await sleep(35_000);
  check("stop: the launcher's next look leaves the stop alone", heldPath() === stopDir && since(looksFrom).length === 0, { now: named(heldPath()), writes: shown(since(looksFrom)) });
  bubblewrap("new");
  await until(() => heldPath() === appended && !fs.existsSync(path.join(stopDir, "codex")), 60_000);
  const freed = await turn();
  check("ends: a new enough one came: a turn's command runs again, with nothing else done", ran(freed) && heldPath() === appended, { ...freed, now: named(heldPath()) });

  // ---- late: Set up's answer is from before the stop -----------------------------------------------
  // The launcher's answer to Set up, held in the browser as a slow connection would.
  let answer: (() => Promise<unknown>) | null = null;
  page.on((message: { method: string; params: { requestId: string; request: { method: string } } }) => {
    if (message.method !== "Fetch.requestPaused") return;
    const go = () => page.send("Fetch.continueRequest", { requestId: message.params.requestId });
    if (message.params.request.method === "POST") answer = go;
    else void go();
  });
  await page.send("Fetch.enable", { patterns: [{ urlPattern: "*/v1/codex-bots/ensure", requestStage: "Response" }] });
  // Codex moves and no reply runs: the next look writes that at once, so Set up is there only until then.
  // Moved again (each time to where it is not) when a look came first.
  let ready = false;
  for (let tries = 0; tries < 6 && !ready; tries += 1) {
    const where = heldPath();
    codexIn(where === appended ? "system" : "home");
    ready = (await setUpOffered(6_000)) && heldPath() === where;
    if (!ready) await until(() => heldPath() !== where, 45_000);
  }
  check("late: Settings offers Set up, with no reply running", ready, await rowSays());
  await page.click(BUTTON);
  await until(() => answer !== null, 15_000);
  const lateFrom = Date.now();
  bubblewrap("old");
  // As the watcher saw it, so the write below is the next one it sees.
  await until(() => since(lateFrom).at(-1)?.path === stopDir, 60_000);
  check("late: the launcher put the stop in while Set up's answer was on its way", answer !== null && heldPath() === stopDir, { writes: shown(since(lateFrom)) });
  const stale = Date.now();
  await (answer as (() => Promise<unknown>) | null)?.();
  await until(() => since(stale).length > 0, 15_000);
  const wrote = since(stale)[0]?.path ?? null;
  say(`      late: the answer came ${iso(stale)}; writes ${JSON.stringify(shown(since(stale)))}`);
  check("late: Set up then wrote the PATH from before the stop, the stop's folder first on it", wrote !== null && wrote !== stopDir && wrote.startsWith(`${stopDir}${path.delimiter}`), named(wrote));
  const late = await turn();
  check("late: a turn right after it is tried, and nothing runs", nothingRan(late), { ...late, now: named(heldPath()) });
  await until(() => heldPath() === stopDir, 60_000);
  check("late: the launcher's next look put the stop's folder alone back", heldPath() === stopDir, shown(since(stale)));
  bubblewrap("new");
  await until(() => heldPath() !== stopDir && !fs.existsSync(path.join(stopDir, "codex")), 60_000);
  const last1 = await turn();
  check("ends: and with a new enough one there, a turn's command runs again", ran(last1), last1);
  check("the old bubblewrap never started for a Bot", oldStarts() === 0, oldStartLines());
} catch (error) {
  failures += 1;
  say(`FAIL  ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
} finally {
  await Promise.resolve(chrome?.close()).catch(() => undefined);
  for (const word of waiting.keys()) letGo(word);
  try {
    openbots("stop");
  } catch {
    // not running
  }
  front.closeAllConnections();
  front.close();
  await stub.close();
  if (values.keep) say(`kept ${scratch} and ${scratchHome}`);
  else for (const dir of [scratch, scratchHome]) removeState(dir);
}
say(failures === 0 ? "codex held update e2e: all checks passed" : `codex held update e2e: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
