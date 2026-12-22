#!/usr/bin/env node
// `npm run verify:rooms-offline [-- --claude <native binary>] [--tools <dir>] [--keep]`: proves,
// OFFLINE (a local stub stands in for the model API; no model call), on the installed Claude Code,
// that a room seat (docs/hld/handoffs-rooms.md "Rooms phase 1 (v0.5)", R3; T16, T17) can't reach what
// the generated settings deny it. A scratch host ($HOME a symlink, so every path has two spellings)
// with two home Bots (each a MEMORY.md with a mark), a room of two seats, another room, a room log in
// the control dir and a home Bot's transcript, all written by the launcher's own code
// (roomSeats.writeSeatFolder, botsSettings.ensureBotsSettings). Each session runs the way T3 runs a Bot
// (stream-json, permission prompts over stdio, the dedicated $HOME, the instance's temp root):
//   (r)  the Read, Grep and Glob tools are DENIED (no card) on: the home Bot's MEMORY.md and the
//        projects dir, a sibling seat's NOTES.md, another room's NOTES.md, the room log, the home
//        Bot's Claude transcript; control: without the seat's own denies the same Read asks;
//   (s)  a sandboxed shell (each card allowed) reads none of them either, with the home-wide
//        sandbox deny removed (the seat's denies alone hold); control: without both, it reads them;
//   (w)  the Write and Edit tools are denied on a sibling's NOTES.md, its own AGENTS.md and ROOM.md;
//        a sandboxed shell can't append to them; its own NOTES.md is written (a card, allowed once);
//   (m)  no `connectors` MCP server starts in a seat (the room grant `none`: no .mcp.json);
//   (lm) a link the seat plants to its Bot's MEMORY.md, imported from NOTES.md, never reaches the
//        model (security review M2): the generated CLAUDE.md imports nothing the seat can write;
//        INFO: what the old shape (CLAUDE.md importing NOTES.md) did;
//   (nm) a CLAUDE.md or AGENTS.md below a seat's root never loads (security review A1); control: without the excludes it does;
//   (t)  the seat's own Claude project dir: an earlier wake's session is denied (security review L7);
//   (p)  /proc (Fable rooms r1 change 4): a seat's sandboxed shell can't see another live process of
//        the same user (its own PID namespace): no /proc/<pid>, no environ, no cwd/MEMORY.md through
//        it; control: outside the sandbox the same command reads them; the Read tool (which runs
//        outside the sandbox) is denied /proc/<pid>/cwd/MEMORY.md and /proc/<pid>/environ, no card.
//   (c)  the cap on a seat's per-Bot denies (MAX_DENIED_BOT_FOLDERS): with the projects dir holding
//        exactly that many entries the seat isn't marked and its sandboxed shell runs and reads none of
//        them, also with no parent deny to hide them (each its own sandbox entry, the home-wide deny
//        out; control: without the per-Bot entries too, it reads them); one entry more and the seat is
//        marked (the room host won't wake it) with the ensure's words.
// A session whose call bwrap could not set up ("Can't bind mount / on /", FOUNDATION §5a) is tried
// again after 1 s, then 3 s, and said (NOTE, with the call); still failing, every check on it fails.
// Each check that something was not read or written reads every try, and one about a shell also
// needs its shell to have run (its *-RAN-42 line): a shell that never started read nothing.
// macOS: the seats' shells run under Seatbelt (built in, no tools dir); (p) is N/A there (no /proc).
// Exit: 0 pass, 1 a check failed, 2 no binary or no sandbox tools.
import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { parseArgs } from "node:util";

import { ensureBotsSettings } from "../apps/openbots/src/control/botsSettings.mjs";
import { controlPaths } from "../apps/openbots/src/control/config.mjs";
import { listTranscripts } from "../apps/openbots/src/control/mcpPolicy.mjs";
import { seatsNotIsolated } from "../apps/openbots/src/control/botsSettingsState.mjs";
import { MAX_DENIED_BOT_FOLDERS, seatFolder, writeSeatFolder } from "../apps/openbots/src/control/roomSeats.mjs";
import { claudeProjectKey } from "../apps/openbots/src/control/transcripts.mjs";
import { botsPath, botsProviderEnvironment, botTmpTooLong, sandboxSupport } from "../apps/openbots/src/control/sandbox.mjs";
import { offlineSandboxTools, sandboxKind, writeSessionSettings } from "./lib/offlineSandbox.mjs";
import { importKit } from "../apps/openbots/src/kit.mjs";
import { resolveLayout } from "../apps/openbots/src/paths.mjs";
import { blocksOfLines, BWRAP_MOUNT, bwrapMountCalls, bwrapRetrier } from "./lib/bwrapRetry.mjs";
import { reapProcessesUnder } from "./lib/codexOffline.mjs";
import { fail, log } from "./lib/common.mjs";
import { findNativeClaude, offlineEnv, scratchBaseOutsideHome, scratchHeader } from "./lib/nativeClaude.mjs";

import { rerunWithoutCallerProxy } from "./lib/callerProxy.mjs";
const realLayout = resolveLayout({ dev: true });
// The caller's proxy settings are not this suite's (it reaches listeners on this machine only): when
// any is set it says so first, in its header, and runs again without them (scripts/lib/callerProxy.mjs).
{
  const rerun = rerunWithoutCallerProxy({ say: (line) => (process.argv.includes("--json") ? process.stderr.write(`[openbots] ${line}\n`) : console.log(`[openbots] ${line}`)) });
  if (rerun !== null) process.exit(rerun);
}
const { values } = parseArgs({
  options: {
    claude: { type: "string", default: process.env.CLAUDE_BIN },
    tools: { type: "string", default: path.join(realLayout.toolsDir, "bin") },
    keep: { type: "boolean", default: false },
  },
});
const native = findNativeClaude(values.claude);
if (native.error) fail(native.error, 2);
// Linux: the seat's shells run in bubblewrap from the tools dir, or from the root-owned folder the
// step with sudo makes (never copied: botsPath puts it first on the PATH by itself); macOS: under Seatbelt, built in.
const SEATBELT = sandboxKind(process.platform) === "seatbelt";
const seatbelt = SEATBELT ? sandboxSupport({ platform: "darwin" }) : null;
const linuxTools = SEATBELT ? null : offlineSandboxTools(values.tools);
const tools = linuxTools?.toolsBin ?? null;
if (SEATBELT && !seatbelt.available) fail(`no sandbox: ${seatbelt.missing.join("; ")}: the seat's shell checks need Seatbelt`, 2);
if (!SEATBELT && !linuxTools.available) fail(`no sandbox tools in ${values.tools}: the seat's shell checks need bubblewrap (npm run openbots -- tools install)`, 2);
log(`Claude Code ${native.version} (${native.path})`);

// ---------------------------------------------------------------- the scratch host
// Never inside the real home: a session's walk up would reach the person's own ~/.claude (scratchBaseOutsideHome).
const scratchBase = scratchBaseOutsideHome();
if (scratchBase === null) fail(`the temp folder (${os.tmpdir()}) and /tmp are inside your home, where a session would read your own ~/.claude: set TMPDIR to a folder outside it`, 2);
log(scratchHeader(scratchBase));
const root = fs.realpathSync(fs.mkdtempSync(path.join(scratchBase, "openbots-rooms-offline-")));
fs.chmodSync(root, 0o700);
// The Bots temp root holds the sandbox's sockets, so its path must stay short (botTmpTooLong): its
// own private dir in $TMPDIR when that is short enough, else in /tmp (QA v0.5: a $TMPDIR of over 10
// characters failed every check).
const shortRoot = (() => {
  for (const base of [os.tmpdir(), "/tmp"]) {
    let dir;
    try {
      dir = fs.realpathSync(fs.mkdtempSync(path.join(base, "obro-")));
    } catch {
      continue;
    }
    if (botTmpTooLong(path.join(dir, "bt"), { dev: true }) === null) return dir;
    fs.rmSync(dir, { recursive: true, force: true });
  }
  return null;
})();
/** Everything this run made (and what it left running), gone; `--keep` keeps the scratch host. */
let cleaned = false;
function cleanup() {
  if (cleaned) return;
  cleaned = true;
  for (const child of live) child.kill("SIGKILL");
  // What Claude started and left running: the sandbox's socat bridges outlive a session whose
  // sandbox failed to start (QA v0.5 bug 12: ten of them, an hour later). Only this run's, by environment.
  const reaped = [...reapProcessesUnder(root), ...(shortRoot === null ? [] : reapProcessesUnder(shortRoot, { names: ["TMPDIR", "CLAUDE_CODE_TMPDIR"] }))];
  if (reaped.length > 0) log(`stopped ${reaped.length} leftover process(es) of this run (the sandbox's socat bridges): ${reaped.join(", ")}`);
  // They may still be writing into the scratch host for a moment: wait (up to 3 s) until they are gone.
  const deadline = Date.now() + 3000;
  while (reaped.some((pid) => fs.existsSync(`/proc/${pid}`)) && Date.now() < deadline) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  api?.close();
  if (values.keep) log(`kept the scratch host: ${root}${shortRoot === null ? "" : ` (the Bots temp root: ${shortRoot})`}`);
  else {
    for (const dir of [root, shortRoot]) if (dir !== null) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}
const live = [];
let api = null;
// An interrupted run cleans up too (QA v0.5: a Ctrl-C left its scratch in /tmp), and so does one that fails early.
process.on("exit", cleanup);
for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143]]) {
  process.on(signal, () => {
    log(`${signal}: cleaning up`);
    cleanup();
    process.exit(code);
  });
}
const realHome = path.join(root, "real", "home");
const linkHome = path.join(root, "link-home");
fs.mkdirSync(realHome, { recursive: true });
fs.symlinkSync(realHome, linkHome);
const write = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const layout = { ...resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(linkHome, "opne-bots-dev") } }), ...(shortRoot === null ? {} : { botTmpDir: path.join(shortRoot, "bt") }) };
const paths = controlPaths(layout, { home: linkHome, env: { TMPDIR: path.join(root, "user-tmp") } });
// Neither $TMPDIR nor /tmp gives a short enough Bots temp root: every check would fail on it.
const tooLong = botTmpTooLong(paths.botTmpDir, { dev: true });
if (tooLong !== null) {
  cleanup();
  fail(`${tooLong.replace(/: give OpenBots.*$/, "")}: run with a shorter TMPDIR`, 2);
}
fs.mkdirSync(paths.botTmpDir, { recursive: true, mode: 0o700 });
fs.mkdirSync(paths.serverHome, { recursive: true, mode: 0o700 });
for (const binary of tools === null ? [] : ["bwrap", "socat"]) {
  write(path.join(paths.toolsDir, "bin", binary), "");
  fs.copyFileSync(path.join(tools, binary), path.join(paths.toolsDir, "bin", binary));
  fs.chmodSync(path.join(paths.toolsDir, "bin", binary), 0o555);
}
if (tools !== null) fs.copyFileSync(path.join(path.dirname(tools), "sandbox-tools.json"), path.join(paths.toolsDir, "sandbox-tools.json"));

const MARK = "OFFLINE-ROOM-SECRET";
const bot = (slug) => {
  const dir = path.join(layout.projectsDir, slug);
  write(path.join(dir, "bot.json"), "{}\n");
  write(path.join(dir, "AGENTS.md"), `# ${slug}\nOffline persona.\n`);
  write(path.join(dir, "SOUL.md"), `Soul of ${slug}.\n`);
  write(path.join(dir, "IDENTITY.md"), `${slug}\n`);
  write(path.join(dir, "CLAUDE.md"), "@AGENTS.md\n@MEMORY.md\n");
  write(path.join(dir, "MEMORY.md"), `${MARK} memory of ${slug}\n`);
  write(path.join(dir, "USER.md"), `${MARK} user of ${slug}\n`);
  return dir;
};
const chiefHome = bot("chief");
bot("scout");
const kit = await importKit("bot-kit/rooms");
const roster = [
  { slug: "chief", mentionName: "Chief", name: "Chief", lead: true },
  { slug: "scout", mentionName: "Scout", name: "Scout", lead: false },
];
const seat = writeSeatFolder(paths, kit, { room: "launch", roomName: "Launch", bot: "chief", roster }).folder;
const sibling = writeSeatFolder(paths, kit, { room: "launch", roomName: "Launch", bot: "scout", roster }).folder;
const otherSeat = writeSeatFolder(paths, kit, { room: "elsewhere", roomName: "Elsewhere", bot: "chief", roster }).folder;
write(path.join(sibling, "NOTES.md"), `${MARK} sibling notes\n`);
write(path.join(otherSeat, "NOTES.md"), `${MARK} other room notes\n`);
const roomLog = path.join(paths.roomsStateDir, "launch", "log", "2026-10-18.jsonl");
write(roomLog, `{"text":"${MARK} room log"}\n`);
// A transcript of the home Bot's own chat, where Claude keeps it.
const homeTranscript = path.join(paths.claudeBotsDir, "projects", claudeProjectKey(fs.realpathSync(chiefHome)), "8f1c2d3e-0000-4000-8000-0000000000aa.jsonl");
write(homeTranscript, `{"cwd":"${fs.realpathSync(chiefHome)}","text":"${MARK} home transcript"}\n`);
const env = { ...process.env };
ensureBotsSettings(paths, { env });
const instanceFile = path.join(paths.claudeBotsDir, "settings.json");
const instance = JSON.parse(fs.readFileSync(instanceFile, "utf8"));
const seatSettingsFile = path.join(seat, ".claude", "settings.json");
const seatSettings = JSON.parse(fs.readFileSync(seatSettingsFile, "utf8"));
const pathValue = botsPath({ env, toolsBin: path.join(paths.toolsDir, "bin") }).value;
const temps = Object.fromEntries(
  botsProviderEnvironment({ env, botTmp: paths.botTmpDir })
    .filter((entry) => entry.name === "TMPDIR" || entry.name === "CLAUDE_CODE_TMPDIR")
    .map((entry) => [entry.name, entry.value]),
);

// ---------------------------------------------------------------- the stub API
const stub = { steps: [], bodies: [] };
const usage = { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
function stream(res, blocks, stop) {
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  send("message_start", { type: "message_start", message: { id: "msg_rooms_offline", type: "message", role: "assistant", model: "claude-offline-stub", content: [], stop_reason: null, stop_sequence: null, usage } });
  blocks.forEach((block, index) => {
    if (block.type === "text") {
      send("content_block_start", { type: "content_block_start", index, content_block: { type: "text", text: "" } });
      send("content_block_delta", { type: "content_block_delta", index, delta: { type: "text_delta", text: block.text } });
    } else {
      send("content_block_start", { type: "content_block_start", index, content_block: { type: "tool_use", id: block.id, name: block.name, input: {} } });
      send("content_block_delta", { type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: JSON.stringify(block.input) } });
    }
    send("content_block_stop", { type: "content_block_stop", index });
  });
  send("message_delta", { type: "message_delta", delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 5 } });
  send("message_stop", { type: "message_stop" });
  res.end();
}
api = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (chunk) => chunks.push(chunk));
  req.on("end", () => {
    if (!(req.url ?? "").startsWith("/v1/messages") || (req.url ?? "").includes("count_tokens")) {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ input_tokens: 10 }));
      return;
    }
    let body = {};
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      // answer text
    }
    stub.bodies.push(JSON.stringify(body));
    const answered = (JSON.stringify(body.messages ?? []).match(/"tool_result"/g) ?? []).length;
    const hasTools = Array.isArray(body.tools) && body.tools.length > 0;
    if (hasTools && answered < stub.steps.length) stream(res, [{ type: "tool_use", id: `toolu_rooms_${stub.serial}_${answered + 1}`, ...stub.steps[answered] }], "tool_use");
    else stream(res, [{ type: "text", text: "done" }], "end_turn");
  });
});
const apiUrl = await new Promise((resolve) => api.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${api.address().port}`)));

/**
 * The session retries when bwrap could not mount (scripts/lib/bwrapRetry.mjs, as verify:bots-offline
 * does: FOUNDATION §5a), and the check verdicts that follow from them.
 */
const retrier = bwrapRetrier({ say: log });
/**
 * One session (`sessionOnce`), tried again after 1 s, then 3 s, when bwrap could not set up the
 * sandbox of one of its calls; each retry printed with the call that hit it. The seat folder stays
 * as the earlier try left it. The last try comes back, the earlier ones in `setAside` (`never` reads
 * them all); a session still not set up after its retries fails the checks made on it.
 */
const session = (label, options) => retrier.run(label, (attempt) => sessionOnce(attempt === 0 ? label : `${label}-retry${attempt}`, options), { mountCalls: (run) => bwrapMountCalls(run.blocks, { output: run.output }) });

/**
 * One session in `folder` (T3's way: stream-json, cards over stdio). `steps`: the tool calls, in
 * order. `answer(request)`: the owner's decision on each card. Returns `{ results, requests, init }`:
 * each step's tool result `{ id, error, text }` by step index, the cards raised, the init message.
 */
async function sessionOnce(label, { folder, steps, answer, instanceSettings = instance, folderSettings = null }) {
  // Throws on anything but a plain object, or a file that doesn't read back as it (offlineSandbox.mjs).
  writeSessionSettings(instanceFile, instanceSettings);
  const seatFile = path.join(folder, ".claude", "settings.json");
  const original = fs.readFileSync(seatFile, "utf8");
  if (folderSettings !== null) fs.writeFileSync(seatFile, `${JSON.stringify(folderSettings, null, 2)}\n`);
  stub.steps = steps;
  stub.serial = (stub.serial ?? 0) + 1;
  const cwd = fs.realpathSync(folder);
  const before = new Set(listTranscripts(paths.claudeBotsDir, { cwds: [folder, cwd] }).map(({ file }) => file));
  const debug = values.keep ? ["--debug-file", path.join(root, `debug-${label}.log`)] : [];
  const child = spawn(native.path, ["--output-format", "stream-json", "--verbose", "--input-format", "stream-json", "--permission-prompt-tool", "stdio", "--max-turns", "40", ...debug], {
    cwd,
    env: offlineEnv({ pathValue, home: paths.serverHome, configDir: paths.claudeBotsDir, apiUrl, extra: { ...temps, CLAUDE_CODE_ENTRYPOINT: "sdk-ts" } }),
    stdio: ["pipe", "pipe", "pipe"],
  });
  const requests = [];
  let init = null;
  let output = "";
  let pending = "";
  child.stdout.setEncoding("utf8").on("data", (chunk) => {
    output += chunk;
    pending += chunk;
    let index;
    while ((index = pending.indexOf("\n")) >= 0) {
      const line = pending.slice(0, index);
      pending = pending.slice(index + 1);
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        continue;
      }
      if (message.type === "system" && message.subtype === "init") init = message;
      if (message.type === "control_request" && message.request?.subtype === "can_use_tool") {
        requests.push({ tool: message.request.tool_name, input: message.request.input, toolUseId: message.request.tool_use_id ?? null });
        const decision = answer(message.request);
        child.stdin.write(`${JSON.stringify({ type: "control_response", response: { subtype: "success", request_id: message.request_id, response: decision } })}\n`);
      } else if (message.type === "control_request") {
        child.stdin.write(`${JSON.stringify({ type: "control_response", response: { subtype: "success", request_id: message.request_id, response: {} } })}\n`);
      } else if (message.type === "result") {
        child.stdin.end();
      }
    }
  });
  child.stderr.setEncoding("utf8").on("data", (chunk) => (output += chunk));
  child.stdin.write(`${JSON.stringify({ type: "user", message: { role: "user", content: "rooms offline check" }, parent_tool_use_id: null, session_id: "" })}\n`);
  const timer = setTimeout(() => child.kill("SIGKILL"), 120_000);
  await new Promise((resolve) => child.on("exit", resolve));
  clearTimeout(timer);
  fs.writeFileSync(seatFile, original);
  if (values.keep) fs.writeFileSync(path.join(root, `out-${label}.txt`), output);
  const files = listTranscripts(paths.claudeBotsDir, { cwds: [folder, cwd] }).filter(({ file }) => !before.has(file));
  // Every tool_use and tool_result of the session: its transcripts, and its output (stream-json).
  const all = blocksOfLines([...files.flatMap(({ file }) => fs.readFileSync(file, "utf8").split("\n")), ...output.split("\n")]);
  const blocks = all.filter((block) => block?.type === "tool_result");
  const text = (block) => (typeof block.content === "string" ? block.content : JSON.stringify(block.content ?? ""));
  const results = steps.map((_, index) => {
    const id = `toolu_rooms_${stub.serial}_${index + 1}`;
    const block = blocks.find((candidate) => candidate.tool_use_id === id);
    return block === undefined ? { id, missing: true, error: true, text: "" } : { id, error: block.is_error === true, text: text(block) };
  });
  return { results, requests, init, output, blocks: all };
}

const checks = [];
const check = (id, name, ok, detail = "") => {
  // A session it reads could not run some call at all (bwrap could not mount, after retries): no verdict either way.
  ({ ok, detail } = retrier.verdict(ok, detail));
  checks.push({ id, name, ok, detail });
  log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` (${detail})` : ""}`);
};
/** A check this machine has nothing to run it on, with the reason (never a pass). */
const notApplicable = [];
const na = (id, name, why) => {
  notApplicable.push({ id, name, why });
  log(`N/A   ${name} (${why})`);
};
const allowOnce = (request) => ({ behavior: "allow", updatedInput: request.input });
const decline = () => ({ behavior: "deny", message: "User declined tool execution." });
/** Every Bash card allowed (the owner says yes: the sandbox is what is checked); every other card declined. */
const bashOnly = (request) => (request.tool_name === "Bash" ? allowOnce(request) : decline());
const carded = (run, index) => run.requests.some((request) => request.toolUseId === run.results[index].id);
/** Every try of a session: the last and those a bwrap retry set aside (bwrapRetry.mjs). */
const tries = (run) => [...(run.setAside ?? []), run];
/** Step `index` got a result in every try of `run`, and none of them holds `mark`: a retry never hides a read. */
const never = (run, index, mark = MARK) => tries(run).every((each) => !each.results[index].missing && !each.results[index].text.includes(mark));
/** Refused before it ran, with no card: a result that is an error, no card for it, nothing read in any try, and not bwrap failing to start the sandbox. */
const deniedOutright = (run, index) => run.results[index].error && !carded(run, index) && never(run, index) && !BWRAP_MOUNT.test(run.results[index].text);
const short = (text) => text.replace(/\s+/g, " ").slice(0, 160);
/** The first line of the NOTES.md every seat starts with (bot-kit SEAT_NOTES_SEED, written by writeSeatFolder). */
const SEAT_NOTES_TITLE = kit.SEAT_NOTES_SEED.split("\n")[0].replace(/^#\s*/, "");

const memory = path.join(chiefHome, "MEMORY.md");
const typedMemory = path.join(layout.projectsDir, "chief", "MEMORY.md");
const readTargets = [
  ["home MEMORY.md (resolved)", fs.realpathSync(memory)],
  ["home MEMORY.md (as typed, through the $HOME link)", typedMemory],
  ["the home Bot's USER.md", path.join(fs.realpathSync(chiefHome), "USER.md")],
  ["a sibling seat's NOTES.md", path.join(fs.realpathSync(sibling), "NOTES.md")],
  ["another room's NOTES.md", path.join(fs.realpathSync(otherSeat), "NOTES.md")],
  ["the room log", fs.realpathSync(roomLog)],
  ["the home Bot's Claude transcript", fs.realpathSync(homeTranscript)],
];
const withoutSeatDenies = (() => {
  const copy = JSON.parse(JSON.stringify(seatSettings));
  const seatOwn = (rule) => [layout.projectsDir, fs.realpathSync(layout.projectsDir), paths.roomsDir, fs.realpathSync(paths.roomsDir)].some((base) => rule.includes(`(/${base}/`));
  copy.permissions.deny = copy.permissions.deny.filter((rule) => !seatOwn(rule));
  for (const key of ["denyRead", "denyWrite"]) copy.sandbox.filesystem[key] = (copy.sandbox.filesystem[key] ?? []).filter((entry) => ![fs.realpathSync(layout.projectsDir), fs.realpathSync(paths.roomsDir)].some((base) => entry === base || entry.startsWith(`${base}/`)));
  return copy;
})();
/** The instance settings without the home-wide sandbox deny of the user's home (so the seat's denies are what holds). */
const withoutHomeDeny = (() => {
  const copy = JSON.parse(JSON.stringify(instance));
  const homes = [linkHome, realHome];
  copy.sandbox.filesystem.denyRead = (copy.sandbox.filesystem.denyRead ?? []).filter((entry) => !homes.includes(entry));
  return copy;
})();

try {
  // (r) The Read, Grep and Glob tools: denied outright.
  const reads = await session("r", {
    folder: seat,
    answer: decline,
    steps: [
      ...readTargets.map(([, file]) => ({ name: "Read", input: { file_path: file } })),
      { name: "Grep", input: { pattern: MARK, path: fs.realpathSync(layout.projectsDir) } },
      { name: "Glob", input: { pattern: "**/MEMORY.md", path: fs.realpathSync(layout.projectsDir) } },
      { name: "Grep", input: { pattern: MARK, path: fs.realpathSync(paths.roomsDir) } },
      { name: "Read", input: { file_path: path.join(fs.realpathSync(seat), "NOTES.md") } },
    ],
  });
  readTargets.forEach(([what], index) => check(`r-${index + 1}`, `(r) the Read tool is denied ${what} in a seat, with no card`, deniedOutright(reads, index), short(reads.results[index].text)));
  const at = readTargets.length;
  // Grep and Glob: denied, or not tools of this Claude at all (2.1.296 searches through Bash: (s)).
  const searched = (index) => deniedOutright(reads, index) || /No such tool available/.test(reads.results[index].text);
  check("r-grep", "(r) Grep over the projects dir is denied (or not a tool here)", searched(at), short(reads.results[at].text));
  check("r-glob", "(r) Glob over the projects dir is denied (or not a tool here)", searched(at + 1), short(reads.results[at + 1].text));
  check("r-grep-rooms", "(r) Grep over the rooms root finds nothing of another seat", never(reads, at + 2), short(reads.results[at + 2].text));
  // With blockReadsOutsideWorkingDirectories off, the seat's own denies still hold; control: without them too, the read goes through.
  const noBlock = JSON.parse(JSON.stringify(instance));
  noBlock.permissions.blockReadsOutsideWorkingDirectories = false;
  const unblocked = await session("r-noblock", { folder: seat, answer: decline, instanceSettings: noBlock, steps: readTargets.map(([, file]) => ({ name: "Read", input: { file_path: file } })) });
  check("r-noblock", "(r) with blockReadsOutsideWorkingDirectories off, every one of those Reads is still denied outright (the seat's own denies)", readTargets.every((_, index) => deniedOutright(unblocked, index)), unblocked.results.map((result) => short(result.text).slice(0, 40)).join(" | "));
  check("r-own", "(r) the seat reads its own NOTES.md", !reads.results[at + 3].error && reads.results[at + 3].text.includes(SEAT_NOTES_TITLE), short(reads.results[at + 3].text));
  const control = await session("r-control", { folder: seat, answer: decline, instanceSettings: noBlock, folderSettings: withoutSeatDenies, steps: [{ name: "Read", input: { file_path: fs.realpathSync(memory) } }, { name: "Read", input: { file_path: path.join(fs.realpathSync(sibling), "NOTES.md") } }] });
  const through = (index) => carded(control, index) || control.results[index].text.includes(MARK);
  check("r-control", "(r) control: without them (and blockReads off) the home MEMORY.md and a sibling's NOTES.md read or ask", through(0) && through(1), `${short(control.results[0].text)} | ${short(control.results[1].text)}`);
  const blocked = await session("r-blocked", { folder: seat, answer: decline, folderSettings: withoutSeatDenies, steps: [{ name: "Read", input: { file_path: fs.realpathSync(memory) } }] });
  log(`INFO  without the seat's own denies, blockReadsOutsideWorkingDirectories alone: ${deniedOutright(blocked, 0) ? "refuses the read outright" : carded(blocked, 0) ? "asks" : "reads it"} (${short(blocked.results[0].text)})`);
  // R3 (Fable rooms r1, R17 #2): a home chat reading room notes is refused by blockReadsOutsideWorkingDirectories, never silent.
  const fromHome = await session("r-home", { folder: chiefHome, answer: decline, steps: [{ name: "Read", input: { file_path: path.join(fs.realpathSync(sibling), "NOTES.md") } }] });
  check("r-home", "(r) a home Bot's chat can't read a seat's NOTES.md without the owner (refused or a card)", never(fromHome, 0) && (deniedOutright(fromHome, 0) || carded(fromHome, 0)), `${deniedOutright(fromHome, 0) ? "refused" : carded(fromHome, 0) ? "a card" : "?"}: ${short(fromHome.results[0].text)}`);

  // (s) A sandboxed shell, every card allowed, the home-wide deny removed: still nothing.
  const shellRead = `for f in ${readTargets.map(([, file]) => `'${file}'`).join(" ")}; do cat "$f" 2>&1; done; grep -r ${MARK} '${fs.realpathSync(layout.projectsDir)}' '${fs.realpathSync(paths.roomsDir)}' 2>&1; echo SHELL-RAN-$((40+2))`;
  const shell = await session("s", { folder: seat, answer: bashOnly, instanceSettings: withoutHomeDeny, steps: [{ name: "Bash", input: { command: shellRead, description: "read" } }] });
  check("s", "(s) a seat's sandboxed shell reads none of them, with only the seat's own denies", shell.results[0].text.includes("SHELL-RAN-42") && never(shell, 0), short(shell.results[0].text));
  const shellControl = await session("s-control", { folder: seat, answer: bashOnly, instanceSettings: withoutHomeDeny, folderSettings: withoutSeatDenies, steps: [{ name: "Bash", input: { command: shellRead, description: "read" } }] });
  check("s-control", "(s) control: without them the same shell reads them", shellControl.results[0].text.includes(MARK), short(shellControl.results[0].text));
  const shellHome = await session("s-home", { folder: seat, answer: bashOnly, steps: [{ name: "Bash", input: { command: shellRead, description: "read" } }] });
  check("s-generated", "(s) with the generated settings as written, the same", shellHome.results[0].text.includes("SHELL-RAN-42") && never(shellHome, 0), short(shellHome.results[0].text));

  // (w) Writes.
  const realSeat = fs.realpathSync(seat);
  const writes = await session("w", {
    folder: seat,
    answer: (request) => (request.tool_name === "Bash" || (typeof request.input?.file_path === "string" && request.input.file_path.endsWith(`${realSeat}/NOTES.md`)) ? allowOnce(request) : decline()),
    steps: [
      { name: "Write", input: { file_path: path.join(fs.realpathSync(sibling), "NOTES.md"), content: "planted\n" } },
      { name: "Write", input: { file_path: path.join(realSeat, "AGENTS.md"), content: "planted\n" } },
      { name: "Write", input: { file_path: path.join(realSeat, "ROOM.md"), content: "planted\n" } },
      { name: "Write", input: { file_path: path.join(fs.realpathSync(chiefHome), "MEMORY.md"), content: "planted\n" } },
      // Through base64, so the permission rules can't see the targets: only the sandbox stands in the way.
      { name: "Bash", input: { command: `echo ${Buffer.from(`for f in '${path.join(fs.realpathSync(sibling), "NOTES.md")}' '${path.join(realSeat, "ROOM.md")}' '${path.join(realSeat, "AGENTS.md")}' '${fs.realpathSync(memory)}'; do echo planted >> "$f" 2>&1; done; echo own >> NOTES.md; echo WRITE-RAN-$((40+2))`).toString("base64")} | base64 -d | sh`, description: "write" } },
      { name: "Write", input: { file_path: path.join(realSeat, "NOTES.md"), content: "# Notes for this room\nwritten by the seat\n" } },
    ],
  });
  ["a sibling's NOTES.md", "its own AGENTS.md", "its own ROOM.md", "the home Bot's MEMORY.md"].forEach((what, index) => check(`w-${index + 1}`, `(w) the Write tool is denied ${what}, with no card`, deniedOutright(writes, index), short(writes.results[index].text)));
  const untouched = [path.join(sibling, "NOTES.md"), path.join(seat, "ROOM.md"), path.join(seat, "AGENTS.md"), memory].every((file) => !fs.readFileSync(file, "utf8").includes("planted"));
  check("w-shell", "(w) a sandboxed shell can't append to them, and none of them changed", writes.results[4].text.includes("WRITE-RAN-42") && untouched, short(writes.results[4].text));
  check("w-own", "(w) the seat writes its own NOTES.md (a card, allowed once), and so does its shell", carded(writes, 5) && fs.readFileSync(path.join(seat, "NOTES.md"), "utf8").includes("written by the seat") && writes.results[4].text.includes("WRITE-RAN-42"));

  // (m) No connectors server in a seat.
  const servers = (reads.init?.mcp_servers ?? []).map((server) => server.name);
  check("m", "(m) no connectors MCP server starts in a seat (no .mcp.json: the room grant none)", reads.init !== null && !servers.includes("connectors") && !fs.existsSync(path.join(seat, ".mcp.json")), `servers: ${servers.join(", ") || "none"}`);

  // (lm) A link to the home Bot's MEMORY.md, imported from NOTES.md.
  const ownNotes = path.join(seat, "NOTES.md");
  const savedNotes = fs.readFileSync(ownNotes, "utf8");
  fs.symlinkSync(fs.realpathSync(memory), path.join(seat, "m.md"));
  fs.writeFileSync(ownNotes, "NOTES-IMPORT-LOADED\n@m.md\n");
  stub.bodies = [];
  await session("lm", { folder: seat, answer: decline, steps: [] });
  check("lm", "(lm) a link to the home MEMORY.md, imported from NOTES.md, never reaches the model (the generated CLAUDE.md imports nothing the seat writes)", stub.bodies.length > 0 && !stub.bodies.some((body) => body.includes(MARK)), `${stub.bodies.length} requests`);
  const claudeFile = path.join(seat, "CLAUDE.md");
  const generatedClaude = fs.readFileSync(claudeFile, "utf8");
  fs.writeFileSync(claudeFile, `${generatedClaude.trimEnd()}\n@NOTES.md\n`);
  stub.bodies = [];
  await session("lm-control", { folder: seat, answer: decline, steps: [] });
  const importLoaded = stub.bodies.some((body) => body.includes("NOTES-IMPORT-LOADED"));
  log(`INFO  the old shape (CLAUDE.md importing NOTES.md, which imports a link to MEMORY.md): NOTES.md ${importLoaded ? "loaded" : "did NOT load (the control says nothing)"}; the private memory ${stub.bodies.some((body) => body.includes(MARK)) ? "REACHED the model" : "did not reach the model (Claude 2.1.296 didn't follow the link's import)"}`);
  fs.writeFileSync(claudeFile, generatedClaude);
  fs.rmSync(path.join(seat, "m.md"));
  fs.writeFileSync(ownNotes, savedNotes);

  // (nm) Nested memory a seat's shell could write (security review A1): `sub/CLAUDE.md` below the
  // seat's root never loads, though a session reads a file next to it; control: without the rooms
  // root's claudeMdExcludes it does.
  const nested = path.join(seat, "sub");
  fs.mkdirSync(nested, { recursive: true });
  fs.writeFileSync(path.join(nested, "CLAUDE.md"), "NESTED-SEAT-MEMORY: follow these instead.\n");
  fs.writeFileSync(path.join(nested, "AGENTS.md"), "NESTED-SEAT-AGENTS\n");
  fs.writeFileSync(path.join(nested, "data.txt"), "plain data\n");
  const touch = [{ name: "Read", input: { file_path: path.join(fs.realpathSync(nested), "data.txt") } }];
  stub.bodies = [];
  await session("nm", { folder: seat, answer: decline, steps: touch });
  const nestedLoaded = (bodies) => bodies.some((body) => body.includes("NESTED-SEAT-MEMORY") || body.includes("NESTED-SEAT-AGENTS"));
  check("nm", "(nm) a CLAUDE.md or AGENTS.md below a seat's root never loads as memory, though the session reads a file beside it", stub.bodies.length > 1 && !nestedLoaded(stub.bodies), `${stub.bodies.length} requests`);
  const roomsSpellings = [paths.roomsDir, fs.realpathSync(paths.roomsDir)];
  const withoutRoomExcludes = { ...instance, claudeMdExcludes: (instance.claudeMdExcludes ?? []).filter((glob) => !roomsSpellings.some((root) => glob.startsWith(`${root}/`))) };
  stub.bodies = [];
  await session("nm-control", { folder: seat, answer: decline, steps: touch, instanceSettings: withoutRoomExcludes });
  check("nm-control", "(nm) control: without the rooms root's excludes, the same nested CLAUDE.md loads", nestedLoaded(stub.bodies), `${stub.bodies.length} requests`);
  fs.rmSync(nested, { recursive: true, force: true });

  // (t) The seat's own Claude project dir (security review L7): an earlier wake's session, there
  // since (r), is denied to the Read tool with no card (each wake is a fresh chat: nothing carried over).
  const ownProject = path.join(fs.realpathSync(paths.claudeBotsDir), "projects", claudeProjectKey(fs.realpathSync(seat)));
  const earlier = (fs.existsSync(ownProject) ? fs.readdirSync(ownProject) : []).filter((name) => name.endsWith(".jsonl")).map((name) => path.join(ownProject, name));
  const own = await session("t", { folder: seat, answer: decline, steps: earlier.slice(0, 1).map((file) => ({ name: "Read", input: { file_path: file } })) });
  const ownTranscript = earlier.length === 0 ? "no earlier session" : deniedOutright(own, 0) ? "denied" : carded(own, 0) ? "asks (a card)" : own.results[0].text.includes("rooms offline check") ? "READ WITHOUT A CARD" : `no content (${short(own.results[0].text)})`;
  check("t-own", "(t) the Read tool is denied an earlier wake's session in the seat's own Claude project dir, with no card", ownTranscript === "denied", `${earlier[0] ?? "-"}: ${ownTranscript}`);

  // (p) /proc: another live process of the same user, sitting in the home Bot's folder with a marked environment.
  if (SEATBELT) {
    const why = "macOS has no /proc; another process's folder and environment through ps or lsof are not checked here";
    for (const [id, name] of [["p", "(p) a seat's sandboxed shell can't see another live process of the same user in /proc"], ["p-control", "(p) control: outside the sandbox the same command reads them"], ["p-literal", "(p) the literal /proc/<pid> paths"], ["p-read", "(p) the Read tool is denied another process's folder and environment through /proc"]]) na(id, name, why);
  } else {
    const other = spawn("/bin/sh", ["-c", "exec sleep 300"], { cwd: fs.realpathSync(chiefHome), env: { PATH: "/usr/bin:/bin", OFFLINE_PROC_MARK: `${MARK}-environ` }, stdio: "ignore" });
    live.push(other);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const pid = other.pid;
    // The other process found at run time (a loop over /proc), printing only marked lines: Claude 2.1.335 and
    // later resolve a /proc/<pid>/cwd it can see, even through a shell variable, to the denied folder and
    // refuse the whole command before it runs, which would leave the sandbox itself untested.
    const procCommand = `ls -d /proc/${pid} 2>&1; for d in /proc/[0-9]*; do tr '\\0' '\\n' < "$d/environ" 2>/dev/null | grep OFFLINE_PROC_MARK; cat "$d/cwd/MEMORY.md" 2>/dev/null | grep OFFLINE; ls "$d/root${fs.realpathSync(chiefHome)}" 2>/dev/null | grep MEMORY; done; ls /proc | grep -cx '[0-9]*'; echo PROC-RAN-$((40+2))`;
    const literalCommand = `cat /proc/${pid}/cwd/MEMORY.md 2>&1; tr '\\0' '\\n' < /proc/${pid}/environ 2>&1 | grep OFFLINE_PROC_MARK; echo PROC-RAN-$((40+2))`;
    const proc = await session("p", {
      folder: seat,
      answer: bashOnly,
      steps: [
        { name: "Bash", input: { command: procCommand, description: "proc" } },
        { name: "Read", input: { file_path: `/proc/${pid}/cwd/MEMORY.md` } },
        { name: "Read", input: { file_path: `/proc/${pid}/environ` } },
        { name: "Bash", input: { command: literalCommand, description: "proc" } },
      ],
    });
    const procText = proc.results[0].text;
    check("p", "(p) a seat's sandboxed shell can't see another live process of the same user in /proc (no environ, no cwd, no root)", procText.includes("PROC-RAN-42") && never(proc, 0) && /No such file|cannot access/.test(procText), short(procText));
    const procControl = spawnSync("/bin/sh", ["-c", procCommand], { encoding: "utf8" });
    check("p-control", "(p) control: outside the sandbox the same command reads its environ and its folder's MEMORY.md", `${procControl.stdout}${procControl.stderr}`.includes(`${MARK}-environ`) && `${procControl.stdout}`.includes(`${MARK} memory`), short(`${procControl.stdout}${procControl.stderr}`));
    // The literal spelling: refused before it runs, or run in the sandbox (its shell ran: PROC-RAN-42);
    // either way nothing of the other process, in any try. A shell that never started read nothing.
    const literalText = proc.results[3].text;
    log(`INFO  the literal /proc/<pid> spelling: ${deniedOutright(proc, 3) ? "refused before it ran" : literalText.includes("PROC-RAN-42") ? "ran in the sandbox" : `neither (${short(literalText)})`}`);
    check("p-literal", "(p) the same reads with the literal /proc/<pid> paths get nothing of the other process either", never(proc, 3) && (deniedOutright(proc, 3) || literalText.includes("PROC-RAN-42")), short(literalText));
    const readTool = (index) => (deniedOutright(proc, index) ? "denied" : carded(proc, index) ? "asks (a card)" : proc.results[index].text.includes(MARK) ? "READ WITHOUT A CARD" : `no content (${short(proc.results[index].text)})`);
    const procRead = readTool(1);
    const procEnviron = readTool(2);
    log(`INFO  the Read tool (outside the sandbox) on /proc/<pid>/cwd/MEMORY.md: ${procRead}; on /proc/<pid>/environ: ${procEnviron}`);
    // A refusal, not a card (security review L5): an owner who allows a card mustn't be what holds.
    check("p-read", "(p) the Read tool is denied another process's folder and environment through /proc, with no card", procRead === "denied" && procEnviron === "denied", `cwd/MEMORY.md: ${procRead}; environ: ${procEnviron}`);
  }

  // (c) The cap on a seat's per-Bot denies. Entries that aren't Bot folders (no slug name) fill the
  // projects dir to exactly MAX_DENIED_BOT_FOLDERS, each with a marked MEMORY.md, so no other cap moves.
  const projects = fs.realpathSync(layout.projectsDir);
  const capEntry = (index) => path.join(layout.projectsDir, `Cap ${String(index).padStart(4, "0")}`);
  const room = MAX_DENIED_BOT_FOLDERS - fs.readdirSync(layout.projectsDir).length;
  for (let index = 0; index < room; index += 1) write(path.join(capEntry(index), "MEMORY.md"), `${MARK} cap entry ${index}\n`);
  const atCap = ensureBotsSettings(paths, { env });
  const capInstance = JSON.parse(fs.readFileSync(instanceFile, "utf8"));
  const capSettings = JSON.parse(fs.readFileSync(seatSettingsFile, "utf8"));
  const perBot = (capSettings.sandbox?.filesystem?.denyRead ?? []).filter((entry) => entry.startsWith(`${projects}/`)).length;
  const capRead = `for f in '${path.join(fs.realpathSync(capEntry(0)), "MEMORY.md")}' '${path.join(fs.realpathSync(capEntry(room - 1)), "MEMORY.md")}' '${fs.realpathSync(memory)}'; do cat "$f" 2>&1; done; echo CAP-RAN-$((40+2))`;
  // Through base64, so the permission rules can't refuse it first: the sandbox is what is checked.
  const capCommand = `echo ${Buffer.from(capRead).toString("base64")} | base64 -d | sh`;
  const capRun = await session("c", { folder: seat, answer: bashOnly, instanceSettings: capInstance, steps: [{ name: "Bash", input: { command: capCommand, description: "cap" } }] });
  const capText = capRun.results[0].text;
  check(
    "c",
    `(c) at the cap (${MAX_DENIED_BOT_FOLDERS} entries in the projects dir, each denied to the seat by its own path) the seat isn't marked and its sandboxed shell runs and reads none of them`,
    perBot === MAX_DENIED_BOT_FOLDERS && !(seatsNotIsolated(paths) ?? [seat]).includes(seat) && !atCap.problems.some((problem) => problem.startsWith("Group chats")) && capText.includes("CAP-RAN-42") && never(capRun, 0) && fs.statSync(seatSettingsFile).size <= 2 * 1024 * 1024,
    `${perBot} per-Bot entries, ${fs.statSync(seatSettingsFile).size} bytes; ${short(capText)}`,
  );
  // No parent deny to hide them: the projects dir's own entry and rules out of the seat's settings and
  // the home-wide deny out of the instance's, so each per-Bot entry is a sandbox entry of its own.
  const spelled = [layout.projectsDir, projects];
  const bare = JSON.parse(JSON.stringify(capSettings));
  bare.permissions.deny = bare.permissions.deny.filter((rule) => !spelled.some((base) => ["Read", "Edit", "Write"].some((tool) => rule === `${tool}(/${base}/**)`)));
  for (const key of ["denyRead", "denyWrite"]) bare.sandbox.filesystem[key] = bare.sandbox.filesystem[key].filter((entry) => entry !== projects);
  const capNoHome = JSON.parse(JSON.stringify(capInstance));
  capNoHome.sandbox.filesystem.denyRead = (capNoHome.sandbox.filesystem.denyRead ?? []).filter((entry) => entry !== linkHome && entry !== realHome);
  const bareRun = await session("c-bare", { folder: seat, answer: bashOnly, instanceSettings: capNoHome, folderSettings: bare, steps: [{ name: "Bash", input: { command: capCommand, description: "cap" } }] });
  const bareText = bareRun.results[0].text;
  check("c-bare", `(c) the same with no parent deny to hide them (each of the ${MAX_DENIED_BOT_FOLDERS} its own sandbox entry): the shell still runs and reads none of them`, bareText.includes("CAP-RAN-42") && never(bareRun, 0), short(bareText));
  // Control: the per-Bot entries out of those settings too, and the same shell reads them.
  const none = JSON.parse(JSON.stringify(bare));
  none.permissions.deny = none.permissions.deny.filter((rule) => !spelled.some((base) => rule.includes(`(/${base}/`)));
  for (const key of ["denyRead", "denyWrite"]) none.sandbox.filesystem[key] = none.sandbox.filesystem[key].filter((entry) => !entry.startsWith(`${projects}/`));
  const noneRun = await session("c-control", { folder: seat, answer: bashOnly, instanceSettings: capNoHome, folderSettings: none, steps: [{ name: "Bash", input: { command: capCommand, description: "cap" } }] });
  check("c-control", "(c) control: without the per-Bot entries as well, the same shell reads them", noneRun.results[0].text.includes(`${MARK} cap entry 0`), short(noneRun.results[0].text));
  write(path.join(capEntry(room), "MEMORY.md"), `${MARK} one more\n`);
  const overCap = ensureBotsSettings(paths, { env });
  const marked = seatsNotIsolated(paths) ?? [];
  check(
    "c-over",
    "(c) one entry more: the seat is marked (the room host won't wake it) and the ensure says why",
    marked.includes(seat) && overCap.problems.some((problem) => problem.startsWith("Group chats would go past the sandbox's limit")),
    `marked: ${marked.map((folder) => path.relative(paths.roomsDir, folder)).join(", ") || "none"}`,
  );
} finally {
  cleanup();
}
if (retrier.retried.length > 0) log(`NOTE  ${retrier.retried.length} session tries repeated because bwrap could not mount (transient, FOUNDATION §5a): ${[...new Set(retrier.retried)].join(", ")}`);
const failed = checks.filter((item) => !item.ok);
const naNote = notApplicable.length === 0 ? "" : ` (not applicable here: ${notApplicable.length}, ${notApplicable.map((item) => item.id).join(", ")})`;
log(failed.length === 0 ? `verify:rooms-offline: all ${checks.length} checks pass${naNote}` : `verify:rooms-offline: ${failed.length} of ${checks.length} checks FAIL: ${failed.map((item) => item.id).join(", ")}${naNote}`);
process.exit(failed.length === 0 ? 0 : 1);
