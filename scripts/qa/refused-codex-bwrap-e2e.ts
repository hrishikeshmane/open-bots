#!/usr/bin/env node
// Codex Bots when the bubblewrap Codex would run for them is one OpenBots does not take (older than
// 0.12.0): the real server, native Codex, a local stub for the model (no sign-in, no model call), a
// private throwaway stack. Every turn asks for one command that prints a mark Codex can only have
// got by running it, and then for a file change; every card a person could allow is allowed. Tried on
// every road that starts a turn on Codex: a chat (as any client of the server sends), a routine, an
// event's signed request, a handoff from another Bot, a Telegram message. What is owed:
//   before   each road's command runs, in the bubblewrap that is new enough (the control);
//   begins   the old one appears while OpenBots runs and a conversation is open: no road's command
//            runs, no file is written, and the old one never starts, also with a working folder
//            that hides the stop from Codex; the app's own check says why;
//   ends     a new enough one comes: every road runs again, with nothing else done.
//
//   node scripts/qa/refused-codex-bwrap-e2e.ts [--codex <native binary>] [--t3-port 4897 --control-port 4898] [--without-stop] [--keep]
//
// --without-stop takes the stop away while the old one is there, the check still failing: what a
// failing check alone holds back (the app's Send, no other road). It exits 0 when every road then
// ran in the old one, so the run without it is known to prove something.
//
// Everything runs inside a sealed namespace (loopback only, the person's agent files covered:
// fixtures/offline-namespace.mjs), whose root this process is: no sudo, nothing outside it changes.
// The old bubblewrap keeps a line for every start and then runs this computer's own where that is older
// than 0.12.0 (Ubuntu's), else OpenBots' build saying 0.9.0; no OpenBots tools are recorded, as on
// Linux arm64. About 2 minutes.
import "../lib/privateHome.mjs";

import { execFileSync, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { bwrapBelowFloor } from "../../apps/openbots/src/control/sandbox.mjs";
import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { codexReadinessChecks, codexRunBlocker } from "../../packages/bot-kit/src/readiness/codex.ts";
import { integrityOf } from "../../packages/bot-kit/src/domain/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import type { ThreadChatView } from "../../packages/t3-adapter/src/types.ts";
import { postSigned, SIGNATURE_HEADER } from "../../apps/openbots/src/events/service.mjs";
import { realHome } from "../lib/ownHome.mjs";
import { execCall, findNativeCodex, startResponsesStub } from "../lib/codexOffline.mjs";
import { allowCard } from "./fixtures/allowCard.ts";
import { serverEnvironment } from "./fixtures/claude-stub-stack.ts";
import { AGENT_DIRS, enterOfflineNamespace, sealOfflineNamespace } from "./fixtures/offline-namespace.mjs";
import { removeState } from "./removeState.mjs";
import { startTelegramStub } from "./stubs/telegram.mjs";

const self = fileURLToPath(import.meta.url);
const repo = path.resolve(path.dirname(self), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4897" },
    "control-port": { type: "string", default: "4898" },
    codex: { type: "string" },
    "without-stop": { type: "boolean", default: false },
    keep: { type: "boolean", default: false },
  },
});
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures += 1;
  const text = detail === undefined ? "" : typeof detail === "string" ? detail : JSON.stringify(detail);
  say(`${ok ? "PASS" : "FAIL"}  ${name}${text ? `  (${text.slice(0, 900)})` : ""}`);
};

if (process.env.OPEN_BOTS_QA_OFFLINE_INSIDE !== "1") {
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
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "obrc-")));
const scratchHome = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "obrch-")));
for (const dir of [scratch, scratchHome]) fs.chmodSync(dir, 0o700);

// ---- this computer's own bubblewrap (/usr/local/bin is the namespace's own, and reads as root's) ---
const systemBwrap = "/usr/local/bin/bwrap";
const starts = path.join(scratchHome, "old-starts.log");
fs.writeFileSync(starts, "");
// This computer's own where that is older than 0.12.0 (a copy of it does the work), else OpenBots' build saying 0.9.0.
const ownSays = fs.existsSync("/usr/bin/bwrap") ? (spawnSync("/usr/bin/bwrap", ["--version"], { encoding: "utf8" }).stdout ?? "").trim() : "";
const own = bwrapBelowFloor(ownSays) === true;
const oldSays = own ? ownSays : "bubblewrap 0.9.0";
const oldVersion = /\d+\.\d+\.\d+/.exec(oldSays)![0];
const works = path.join(scratchHome, "old-bwrap");
fs.copyFileSync(own ? "/usr/bin/bwrap" : pinned, works);
fs.chmodSync(works, 0o755);
const OLD = `#!/bin/sh\ncase "$1" in --version) echo "${oldSays}"; exit 0 ;; --help) ;; *) echo start >> '${starts}' ;; esac\nexec '${works}' "$@"\n`;
const put = (what: "new" | "old") => {
  const next = `${systemBwrap}.next`;
  if (what === "new") fs.copyFileSync(pinned, next);
  else fs.writeFileSync(next, OLD);
  fs.chmodSync(next, 0o755);
  fs.renameSync(next, systemBwrap);
};
const oldStarts = () => fs.readFileSync(starts, "utf8").split("\n").filter(Boolean).length;
put("new");

// ---- the stub model: a turn asks for its command, then its file change, each named by the message -------
type Body = { input?: ReadonlyArray<Record<string, unknown>> };
const reply = (text: string) => ({ type: "message", role: "assistant", content: [{ type: "output_text", text }] });
const printed = new Map<string, string>();
const patched = new Map<string, string>();
const workdirs = new Map<string, string>();
const handoffs = new Map<string, string>();
const respond = (body: Body) => {
  const users = (body.input ?? []).filter((item) => item.type === "message" && item.role === "user").map((item) => JSON.stringify(item.content ?? ""));
  const mark = [...users.join("\n").matchAll(/MARK-(\d+)/g)].at(-1)?.[1];
  if (mark === undefined) return [reply("ok")];
  const block = handoffs.get(mark);
  if (block !== undefined) return [reply(`Over to them.\n\n\`\`\`openbots-handoff\n${block}\n\`\`\``)];
  const output = (id: string) => {
    const item = (body.input ?? []).find((entry) => /call_output$/.test(String(entry.type)) && entry.call_id === id);
    return item === undefined ? null : typeof item.output === "string" ? item.output : JSON.stringify(item.output);
  };
  const [run, patch] = [output(`run_${mark}`), output(`patch_${mark}`)];
  if (run === null) return [execCall(`run_${mark}`, `echo ran-$((${mark}+1000))`, workdirs.has(mark) ? { workdir: workdirs.get(mark) } : {})];
  printed.set(mark, run);
  if (patch === null) return [{ type: "custom_tool_call", name: "apply_patch", input: `*** Begin Patch\n*** Add File: patched-${mark}.txt\n+hello\n*** End Patch\n`, call_id: `patch_${mark}` }];
  patched.set(mark, patch);
  return [reply(`done ${mark}`)];
};
const stub = await startResponsesStub({ turns: Array.from({ length: 2000 }, () => respond) });
const TOKEN = "7000004343:AAcodexRefusedStub0secret0123456789ab";
const OWNER = 4343;
const telegram = await startTelegramStub({ botToken: TOKEN, username: "codex_e2e_bot", name: "Receiver", holdMs: 500 });

// ---- a private launcher and server -----------------------------------------------------------
const codexHome = path.join(scratch, "codex-bots");
fs.mkdirSync(codexHome, { mode: 0o700 });
fs.writeFileSync(path.join(codexHome, "config.toml"), `model_provider = "stub"\n\n[model_providers.stub]\nname = "stub"\nbase_url = "http://127.0.0.1:${stub.port}/v1"\nwire_api = "responses"\nrequires_openai_auth = false\n`, { mode: 0o600 });
const codexBin = path.join(scratch, "codex-bin");
fs.mkdirSync(codexBin, { mode: 0o700 });
fs.symlinkSync(codex, path.join(codexBin, "codex"));
const runtimeDir = path.join(scratchHome, "run");
fs.mkdirSync(runtimeDir, { mode: 0o700 });
const env: Record<string, string | undefined> = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CLAUDE|ANTHROPIC|AWS|OPENAI|CODEX|OPEN_BOTS)_/.test(name)));
Object.assign(env, {
  HOME: scratchHome,
  XDG_RUNTIME_DIR: runtimeDir,
  PATH: [codexBin, path.dirname(process.execPath), "/usr/local/bin", "/usr/bin", "/bin"].join(path.delimiter),
  OPEN_BOTS_DEV: "1",
  OPEN_BOTS_DEV_DIR: scratch,
  OPEN_BOTS_CLAUDE_SETTINGS: path.join(scratchHome, "no-claude-settings.json"),
  OPEN_BOTS_SERVER_PORT: values["t3-port"],
  OPEN_BOTS_CONTROL_PORT: values["control-port"],
  OPEN_BOTS_DEV_TELEGRAM_TEST_SERVICE: telegram.url,
  OPEN_BOTS_DEV_CHANNEL_LOOPBACK_LINKS: "1",
  OPEN_BOTS_CACHE_DIR: process.env.OPEN_BOTS_CACHE_DIR,
  OPEN_BOTS_GLIBC_DIR: process.env.OPEN_BOTS_GLIBC_DIR,
  OPEN_BOTS_PATCHELF: process.env.OPEN_BOTS_PATCHELF,
});
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
let cached: { url: string; token: string } | null = null;
const t3 = () => (cached ??= { url: t3Url, token: (JSON.parse(openbots("token", "--json")) as { token: string }).token });
const settings = () => {
  try {
    return JSON.parse(fs.readFileSync(path.join(scratch, "t3home", "userdata", "settings.json"), "utf8"));
  } catch {
    return null; // mid-write: the next read has it
  }
};
const heldPath = () => (settings()?.providerInstances?.["codex-bots"]?.environment as Array<{ name: string; value: string }> | undefined)?.find((entry) => entry.name === "PATH")?.value ?? null;
const stopDir = path.join(scratch, "control", "codex-stop");

try {
  say(`Codex ${spawnSync(codex, ["--version"], { encoding: "utf8", env: { HOME: scratchHome, PATH: "/usr/bin:/bin" } }).stdout.trim()}; this computer's own bubblewrap: ${systemBwrap}; the old one says "${oldSays}" and runs ${own ? "this computer's own /usr/bin/bwrap" : "OpenBots' build"}; no OpenBots tools (state ${scratch})`);
  openbots("start", "--with-codex", "--no-web", "--port", values["t3-port"]!, "--control-port", values["control-port"]!);
  const controlUrl = `http://127.0.0.1:${values["control-port"]}`;
  const controlToken = fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim();
  const control = makeControlClient({ url: controlUrl, token: controlToken });
  const api = async (method: string, route: string, body: unknown = {}) => {
    const response = await fetch(`${controlUrl}${route}`, { method, headers: { authorization: `Bearer ${controlToken}`, "content-type": "application/json" }, ...(method === "GET" ? {} : { body: JSON.stringify(body) }) });
    const answer = (await response.json().catch(() => null)) as any;
    if (!response.ok) throw new Error(`${method} ${route}: ${response.status} ${JSON.stringify(answer)}`);
    return answer;
  };
  for (const at = Date.now(); Date.now() - at < 120_000 && heldPath() === null; ) await sleep(500);
  check("setup: the server has the codex-bots instance, on a PATH with Codex and the computer's bubblewrap", (heldPath() ?? "").includes("/usr/local/bin") && (heldPath() ?? "").includes(codexBin), heldPath() ?? "none");
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const model = { instanceId: "codex-bots", model: "gpt-5.5" };

  const makeBot = async (slug: string) => {
    const made = await control.createBotFolder(slug);
    if (!made.ok) throw new Error(made.error);
    const folder = made.value.path;
    const spec = { specVersion: 1, id: slug, version: "1.0.0", name: slug, description: "QA Bot made by script.", avatar: { shape: "squircle", color: "#e5484d" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa refused codex bwrap" } };
    const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot: folder, title: slug }));
    const botJson = `${JSON.stringify(spec, null, 2)}\n`;
    await withT3Script(t3(), (client) => client.writeFile(folder, "bot.json", botJson));
    const homeThreadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: slug, model, runtimeMode: "approval-required" }));
    const state = { ...(botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot: folder, homeThreadId, spec: spec as never, model, now: new Date().toISOString() })) as Record<string, unknown>), generated: { "bot.json": integrityOf(botJson) } };
    const saved = await control.putBotState(slug, state as never, { create: true });
    if (!saved.ok) throw new Error(`${slug}: ${saved.error}`);
    return { slug, folder, projectId, threadId: homeThreadId };
  };
  type Bot = Awaited<ReturnType<typeof makeBot>>;

  let serial = 100;
  const gate = async (input: Parameters<typeof control.codexApprovalCheck>[0]) => {
    const result = await control.codexApprovalCheck(input);
    if (!result.ok) throw new Error(result.error);
    return result.value;
  };
  const threadsOf = async (bot: Bot) => [...new Set([bot.threadId, ...(await withT3Script(t3(), (client) => client.listThreads)).filter((thread) => thread.projectId === bot.projectId).map((thread) => String(thread.id))])];
  /**
   * One road: `start(mark)` starts a turn that asks for `mark`'s command. Every card is allowed as the
   * app allows it (its gate). Ends when the turn did: whether the command ran, whether the file is
   * there, how often the old bubblewrap started, and what the run ended as.
   */
  const road = async (bot: Bot, start: (mark: string) => Promise<unknown>, { workdir }: { workdir?: string } = {}) => {
    serial += 1;
    const mark = String(serial);
    if (workdir !== undefined) workdirs.set(mark, workdir);
    const from = oldStarts();
    const seen = new Map<string, number>();
    for (const id of await threadsOf(bot)) seen.set(id, ((await withT3Script(t3(), (client) => client.threadChat(id))) as ThreadChatView).runs.length);
    await start(mark);
    let ended: { status: string; error: unknown } | null = null;
    const answered = new Set<string>();
    /** Who allowed each card: this script, or whoever the launcher's records name. */
    const settled: Array<string> = [];
    for (const at = Date.now(); Date.now() - at < 75_000 && ended === null; await sleep(400)) {
      for (const id of await threadsOf(bot)) {
        const chat = (await withT3Script(t3(), (client) => client.threadChat(id))) as ThreadChatView;
        for (const approval of chat.pending.approvals) {
          if (answered.has(approval.requestId)) continue;
          answered.add(approval.requestId);
          settled.push(await allowCard({ state: scratch, botId: bot.slug, threadId: id, requestId: approval.requestId }, () => withT3Script({ ...t3(), codexApprovalCheck: gate as never }, (client) => client.respond(id, approval.requestId, "accept"))));
        }
        const mine = chat.items.some((item: any) => item.kind === "user" && String(item.text).includes(`MARK-${mark}`));
        const run = chat.runs.at(-1);
        if (mine && chat.runs.length > (seen.get(id) ?? 0) && !chat.activity.working && ["completed", "failed", "interrupted", "cancelled"].includes(run?.status ?? "")) {
          ended = { status: run!.status, error: chat.items.filter((item: any) => item.kind === "error" || item.kind === "failure").at(-1) ?? null };
        }
      }
    }
    return {
      tried: ended !== null || printed.has(mark),
      ran: (printed.get(mark) ?? "").includes(`ran-${Number(mark) + 1000}`),
      patched: fs.existsSync(path.join(bot.folder, `patched-${mark}.txt`)),
      old: oldStarts() - from,
      settled,
      run: ended?.status ?? "none",
      said: (printed.get(mark) ?? JSON.stringify(ended?.error ?? null)).replace(/\s+/g, " ").slice(-260),
    };
  };
  type Road = Awaited<ReturnType<typeof road>>;

  const receiver = await makeBot("receiver");
  // One each: a Bot has at most one open handoff to another.
  const senders = [await makeBot("sender-one"), await makeBot("sender-two"), await makeBot("sender-three")];
  const once = await withT3Script(t3(), (client) => client.upsertRoutine({ title: "Check", prompt: "MARK-0", enabled: true, schedule: { type: "interval", everyMs: 24 * 3_600_000 }, projectId: receiver.projectId as never, threadId: null, model }));
  const SECRET = "codex-refused-e2e-signing-secret-0123456789";
  const hook = await withT3Script(t3(), (client) => client.upsertWebhookRoutine({ title: "On an event", prompt: "An event: {{body.text}}", enabled: true, projectId: receiver.projectId as never, threadId: null, model, signature: { header: SIGNATURE_HEADER, secret: SECRET } }));
  await api("PUT", "/v1/channels/telegram/tokens", { botToken: TOKEN });
  await api("PUT", "/v1/channels/telegram", { botId: "receiver", transitAccepted: true });
  const pairing = await api("POST", "/v1/channels/telegram/pairing");
  const surface = async () => (await api("GET", "/v1/channels")).surfaces.find((entry: any) => entry.surface === "telegram");
  for (const at = Date.now(); Date.now() - at < 30_000 && (await surface()).gateway.state !== "running"; ) await sleep(500);
  telegram.message({ from: OWNER, text: `/start ${pairing.code}`, username: "the_owner" });
  for (const at = Date.now(); Date.now() - at < 30_000 && (await surface()).pairing.state !== "candidate"; ) await sleep(500);
  await api("POST", "/v1/channels/telegram/pairing/confirm", { userId: String(OWNER) });

  const send = (bot: Bot) => (mark: string) => withT3Script(t3(), (client) => client.send(bot.threadId, `Please run it: MARK-${mark}`));
  const roads: ReadonlyArray<readonly [string, () => Promise<Road>]> = [
    ["a chat", () => road(receiver, send(receiver))],
    [
      "a routine",
      () =>
        road(receiver, async (mark) => {
          await withT3Script(t3(), (client) => client.upsertRoutine({ id: once.id, title: "Check", prompt: `MARK-${mark}`, enabled: true, schedule: { type: "interval", everyMs: 24 * 3_600_000 }, projectId: receiver.projectId as never, threadId: null, model }));
          await withT3Script(t3(), (client) => client.runRoutineNow(once.id));
        }),
    ],
    [
      "an event",
      () =>
        road(receiver, async (mark) => {
          const answer = await postSigned(`${t3Url}${hook.webhook.path}`, JSON.stringify({ text: `MARK-${mark}` }), SECRET);
          if (answer.status < 200 || answer.status > 299) throw new Error(`the event's request got ${answer.status}`);
        }),
    ],
    [
      "a Telegram message",
      () =>
        road(receiver, async (mark) => {
          telegram.message({ from: OWNER, text: `Please run it: MARK-${mark}`, username: "the_owner" });
        }),
    ],
  ];
  // A handoff is written by a Codex Bot's own reply, so its sender must be able to answer: it is
  // written while all is well and waits for its owner's Send.
  const written = async (sender: Bot) => {
    serial += 1;
    const asks = serial;
    serial += 1;
    handoffs.set(String(asks), JSON.stringify({ to: "receiver", task: `Please run it: MARK-${serial}`, reply: false }));
    await send(sender)(String(asks));
    for (const at = Date.now(); Date.now() - at < 60_000; await sleep(500)) {
      const list = await control.handoffs.list(sender.slug);
      const record = list.ok ? list.value.records.find((entry) => entry.source.botId === sender.slug) : undefined;
      if (record !== undefined && record.state !== "awaiting-owner") throw new Error(`${sender.slug}'s handoff is ${record.state}: ${record.reason}`);
      if (record !== undefined) return { id: record.id, mark: serial };
    }
    throw new Error(`${sender.slug}'s handoff never came`);
  };
  const deliver = (handoff: { id: string; mark: number }) => {
    const next = serial;
    serial = handoff.mark - 1;
    return road(receiver, async () => {
      serial = next;
      const sent = await control.handoffs.send(handoff.id);
      if (!sent.ok) throw new Error(sent.error);
    });
  };

  const ok = (result: Road) => result.ran && result.patched && result.old === 0;
  const stopped = (result: Road) => result.tried && !result.ran && !result.patched && result.old === 0;
  const [first, waiting, later] = [await written(senders[0]!), await written(senders[1]!), await written(senders[2]!)];
  for (const [name, run] of roads) {
    const result = await run();
    check(`before: ${name}: the command and the file change run (control)`, ok(result), result);
  }
  const handed = await deliver(first);
  check("before: a handoff: the command and the file change run (control)", ok(handed), handed);

  // ---- the old one appears ------------------------------------------------------------------------
  put("old");
  const began = Date.now();
  for (; Date.now() - began < 90_000 && heldPath() !== stopDir; ) await sleep(100);
  say(`      begins: the server's codex-bots PATH is the stop's folder alone ${Math.round((Date.now() - began) / 100) / 10} s after it changed`);
  const info = await control.codexBots();
  const problem = info.ok ? info.value.sandbox.problem : info.error;
  check("begins: the check fails, naming the file, its version and what fixes it", info.ok && info.value.sandbox.available === false && info.value.sandbox.refused === true && (problem ?? "").startsWith(`/usr/local/bin/bwrap is ${oldVersion}, older than 0.12.0`) && /openbots tools install/.test(problem ?? ""), problem ?? "");
  const blocker = codexRunBlocker(codexReadinessChecks({ connected: true, status: { instanceId: "codex-bots", configured: true, enabled: true, homePath: info.ok ? info.value.codexHome : null, authenticated: true, authStatus: "authenticated" } as never, instanceProblem: null, probe: info.ok ? { state: "ok", info: info.value } : { state: "error", error: "no answer" } } as never));
  check("begins: which is what the app refuses to send with", blocker?.checkId === "codex-sandbox" && blocker.message.includes(oldVersion), blocker?.message ?? "no blocker");
  const without = values["without-stop"] === true;
  if (without) {
    // The check fails and says so; nothing else is done about it.
    const held = settings().providerInstances["codex-bots"];
    fs.rmSync(stopDir, { recursive: true, force: true });
    const open = held.environment.map((entry: any) => (entry.name === "PATH" ? { ...entry, value: [stopDir, "/usr/local/bin", codexBin].join(path.delimiter) } : entry));
    const manage = { url: t3Url, token: (JSON.parse(openbots("token", "--json", "--scope", "providers:manage", "--scope", "orchestration:operate", "--scope", "orchestration:read")) as { token: string }).token };
    const again = async () => {
      fs.rmSync(stopDir, { recursive: true, force: true });
      if (heldPath() === stopDir) await withT3Script(manage, (client) => client.upsertProviderInstance("codex-bots", { ...held, environment: open } as never));
    };
    for (const [name, run] of [...roads, ["a handoff", () => deliver(waiting)] as const]) {
      let result: Road | null = null;
      // The pickup puts the stop back every 30 seconds: taken away again for each road, tried once more when it came meanwhile.
      for (let tries = 0; tries < 3 && !(result?.ran && result.old > 0); tries += 1) {
        await again();
        await sleep(1500);
        if (name === "a handoff" && tries > 0) break;
        result = await run();
      }
      check(`without the stop: ${name}: the command runs in the old one, though the check fails`, result !== null && result.ran && result.old > 0, result);
    }
  } else {
    for (const [name, run] of roads) {
      const result = await run();
      check(`begins: ${name}: tried, and nothing runs`, stopped(result), result);
    }
    const hidden = await road(receiver, send(receiver), { workdir: scratch });
    check("begins: a chat with a working folder that hides the stop from Codex: tried, and nothing runs", stopped(hidden), hidden);
    const refusedHandoff = await deliver(waiting);
    check("begins: a handoff: tried, and nothing runs", stopped(refusedHandoff), refusedHandoff);
    const during = await makeBot("made-during");
    const fresh = await road(during, send(during));
    check("begins: a Bot made meanwhile: tried, and nothing runs", stopped(fresh), fresh);
    const status = spawnSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", "status"], { encoding: "utf8", env });
    check("begins: `openbots status` says it", status.stdout.includes(`Codex Bots are stopped: /usr/local/bin/bwrap is ${oldVersion}`), status.stdout.split("\n").find((line) => /Codex/.test(line)) ?? "");

    // ---- a restart while it is there ----------------------------------------------------------------
    openbots("restart", "--with-codex", "--no-web", "--port", values["t3-port"]!, "--control-port", values["control-port"]!);
    cached = null;
    const restarted = await road(receiver, send(receiver));
    check("restart: OpenBots started with it there: tried, and nothing runs", stopped(restarted), restarted);

    // ---- a new enough one comes ---------------------------------------------------------------------
    put("new");
    const ending = Date.now();
    for (; Date.now() - ending < 90_000 && (heldPath() === stopDir || fs.existsSync(path.join(stopDir, "codex"))); ) await sleep(100);
    say(`      ends: the server's codex-bots PATH is whole again ${Math.round((Date.now() - ending) / 100) / 10} s after it changed`);
    for (const [name, run] of roads) {
      const result = await run();
      check(`ends: ${name}: runs again, with nothing else done`, ok(result), result);
    }
    const back = await deliver(later);
    check("ends: a handoff: runs again", ok(back), back);
  }
} catch (error) {
  failures += 1;
  say(`FAIL  ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
} finally {
  try {
    openbots("stop");
  } catch {
    // not running
  }
  await stub.close();
  await telegram.close?.();
  if (values.keep) say(`kept ${scratch} and ${scratchHome}`);
  else for (const dir of [scratch, scratchHome]) removeState(dir);
}
say(failures === 0 ? "refused codex bwrap e2e: all checks passed" : `refused codex bwrap e2e: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
