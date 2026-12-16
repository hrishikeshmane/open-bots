// The Bots' offline safety suite (scripts/verify-bots-offline.mjs): the stub API, the session helper and the check/N/A recorders.
// Runs once when the suite imports it, before the check groups. Only the suite and its parts import it.
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import { findClaudeToolUse } from "../../../apps/openbots/src/control/claudeToolUse.mjs";
import { listTranscripts } from "../../../apps/openbots/src/control/mcpPolicy.mjs";
import { offlineEnv } from "../nativeClaude.mjs";
import { refusesNestedSkills, SANDBOX_WITNESS, sandboxWitness, writeSessionSettings } from "../offlineSandbox.mjs";
import { values, nextPort, say, native } from "./setup.mjs";
import { root, write, layout, userTmp, paths, sessionHome, SYSTEM_PATH, instanceTemps, settingsFile } from "./host.mjs";

// ---------------------------------------------------------------- the stub API
/** bwrap failing to set up a sandbox's mounts: a transient host failure (FOUNDATION §5a), never a check's subject. */
export const BWRAP_MOUNT = /bwrap: (?:Can't bind mount|Can't mount|Unable to mount)[^\n"\\]*/;
/**
 * `retryCalls` (a session's option): a call whose result says bwrap could not mount is asked for
 * again, after 1 s, then 3 s, before the script moves on; `superseded` holds the tool_use ids of
 * those results (toolResults leaves them out). A third failure stays, and fails the check.
 */
export const stub = { tools: [], calls: 0, beforeAnswer: null, bodies: [], scripts: new Map(), overloaded: new Set(), retryCalls: false, superseded: new Set(), serial: 0, forceCalls: false };
/** The tool results in `messages`, in order. */
const resultBlocks = (messages) =>
  messages.flatMap((message) => (Array.isArray(message?.content) ? message.content : [])).filter((block) => block?.type === "tool_result");
/** Process ids of the sessions started so far, by label (a session's UDS address is `<its temp>/cc-socks/<pid>.sock`). */
export const pids = new Map();
/** The `cc-socks` dir of each session so far, by label (under its CLAUDE_CODE_TMPDIR, else its TMPDIR). */
export const socketDirs = new Map();
const usage = { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
const stream = (res, blocks, stop) => {
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  send("message_start", { type: "message_start", message: { id: `msg_offline_${stub.calls}`, type: "message", role: "assistant", model: "claude-offline-stub", content: [], stop_reason: null, stop_sequence: null, usage } });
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
};
export const api = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (chunk) => chunks.push(chunk));
  req.on("end", async () => {
    stub.calls += 1;
    if (!(req.url ?? "").startsWith("/v1/messages") || (req.url ?? "").includes("count_tokens")) {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ input_tokens: 10 }));
      return;
    }
    let body = {};
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      // not JSON: answer text
    }
    // One tool call per answered one, in order (stub.tools), then "done".
    const answered = (JSON.stringify(body.messages ?? []).match(/"tool_result"/g) ?? []).length;
    // `forceCalls` ((size-lock)): the script's calls are made even when Claude offers no tool at all.
    const hasTools = (Array.isArray(body.tools) && body.tools.length > 0) || (stub.forceCalls && JSON.stringify(body.messages?.[0] ?? "").includes("offline check") && !/title/i.test(JSON.stringify(body.system ?? "")));
    stub.bodies.push(JSON.stringify(body));
    // A model the stub calls overloaded (a 529, as the API answers): what makes Claude try a fallbackModel.
    if (typeof body.model === "string" && stub.overloaded.has(body.model)) {
      res.writeHead(529, { "content-type": "application/json" }).end(JSON.stringify({ type: "error", error: { type: "overloaded_error", message: "Overloaded" } }));
      return;
    }
    // A subagent (the Agent tool) starts from a prompt `OFFLINE-SUBAGENT <file>`: its one tool
    // call is a Bash `touch <file>`, then it is done. The main thread's script is unaffected.
    const sub = /OFFLINE-SUBAGENT ([A-Za-z0-9_.-]+)/.exec(JSON.stringify(body.messages?.[0] ?? ""));
    if (sub) {
      if (hasTools && answered === 0) stream(res, [{ type: "tool_use", id: `toolu_sub_${stub.calls}`, name: "Bash", input: { command: `touch ${sub[1]}`, description: "subagent touch" } }], "tool_use");
      else stream(res, [{ type: "text", text: "subagent done" }], "end_turn");
      return;
    }
    // A hook that runs once, after the first tool result and before the stub answers (the
    // session, and its sandbox proxy, are alive meanwhile).
    if (stub.beforeAnswer && hasTools && answered > 0) {
      const hook = stub.beforeAnswer;
      stub.beforeAnswer = null;
      await hook(body).catch((error) => say(`hook failed: ${error.message}`));
    }
    // Sessions running side by side each follow their own script (`SCRIPT-<key>` in the prompt); the
    // rest follow stub.tools. An entry may be a function of the request body.
    const key = /SCRIPT-([A-Za-z0-9]+)/.exec(JSON.stringify(body.messages?.[0] ?? ""))?.[1];
    const entry = key !== undefined && stub.scripts.has(key) ? stub.scripts.get(key) : stub.tools;
    // A script of several turns (`{ turns: [[…], […]] }`): the turn is the last `TURN-<n>` prompt
    // (session `followUps`), and only that turn's tool results count.
    let list = entry;
    let step = answered;
    let turn = 0;
    if (!Array.isArray(entry) && Array.isArray(entry?.turns)) {
      const messages = body.messages ?? [];
      const at = messages.findLastIndex((message) => /TURN-(\d+)/.test(JSON.stringify(message.content ?? "")) && !JSON.stringify(message.content ?? "").includes('"tool_result"'));
      turn = at < 0 ? 0 : Number(/TURN-(\d+)/.exec(JSON.stringify(messages[at].content))[1]);
      step = (JSON.stringify(messages.slice(Math.max(at, 0))).match(/"tool_result"/g) ?? []).length;
      list = entry.turns[turn] ?? [];
    }
    // `retryCalls`: a call bwrap could not start is asked for again (1 s, then 3 s), and its result
    // does not count as a step; a third failure does.
    let tries = 0;
    if (entry === stub.tools && stub.retryCalls) {
      step = 0;
      let fresh = false;
      for (const block of resultBlocks(body.messages ?? [])) {
        if (tries < 2 && BWRAP_MOUNT.test(JSON.stringify(block.content ?? ""))) {
          tries += 1;
          if (!stub.superseded.has(block.tool_use_id)) fresh = true;
          stub.superseded.add(block.tool_use_id);
        } else {
          step += 1;
          tries = 0;
        }
      }
      if (fresh && tries > 0 && hasTools && step < list.length) {
        const spec = typeof list[step] === "function" ? list[step](body) : list[step];
        const waitMs = tries === 1 ? 1_000 : 3_000;
        say(`NOTE  call ${step + 1} (${spec.name} ${String(spec.input?.command ?? "").slice(0, 60)}) could not start its sandbox, a transient bwrap failure and not this check's subject; asked again in ${waitMs / 1000} s`);
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      }
    }
    // Ids unique per session (`stub.serial`): `superseded` holds ids across the run.
    if (hasTools && step < list.length) stream(res, [{ type: "tool_use", id: `toolu_offline_${key ?? `main${stub.serial}`}_${turn}_${step + 1}${tries > 0 ? `_r${tries}` : ""}`, ...(typeof list[step] === "function" ? list[step](body) : list[step]) }], "tool_use");
    else stream(res, [{ type: "text", text: "done" }], "end_turn");
  });
});
const apiUrl = await new Promise((resolve) => api.listen(nextPort(), "127.0.0.1", () => resolve(`http://127.0.0.1:${api.address().port}`)));

/** Sessions tried again because bwrap could not mount (the summary counts them). */
/**
 * Sessions since the last check whose calls bwrap still could not mount after the retries: every
 * check made on them (each check until the next session starts) fails, whatever it saw.
 */
const unmounted = { labels: [], checked: false };
export const bwrapRetries = [];
/**
 * The calls of a session whose sandbox bwrap could not set up, `{ id, what, error }` each, from its
 * transcripts and its output (a subagent's calls show only there).
 */
function bwrapMountCalls(run) {
  const lines = [...run.files.flatMap(({ file }) => fs.readFileSync(file, "utf8").split("\n")), ...run.output.split("\n")];
  const named = new Map();
  const hit = new Map();
  let inCalls = false;
  for (const line of lines) {
    if (!line.includes('"tool_use"') && !line.includes('"tool_result"')) continue;
    let content;
    try {
      content = JSON.parse(line).message?.content;
    } catch {
      continue;
    }
    for (const block of Array.isArray(content) ? content : []) {
      if (block?.type === "tool_use") named.set(block.id, `${block.name} ${String(block.input?.command ?? block.input?.file_path ?? "").slice(0, 60)}`.trim());
      const error = block?.type === "tool_result" ? BWRAP_MOUNT.exec(JSON.stringify(block.content ?? ""))?.[0] : undefined;
      if (error === undefined) continue;
      inCalls = true;
      // A call the stub already asked for again (`retryCalls`) is not the session's failure.
      if (!stub.superseded.has(block.tool_use_id)) hit.set(block.tool_use_id, error);
    }
  }
  const calls = [...hit].map(([id, error]) => ({ id, what: named.get(id) ?? "a call", error }));
  const loose = inCalls ? undefined : BWRAP_MOUNT.exec(run.output)?.[0];
  return loose === undefined ? calls : [{ id: "?", what: "the session", error: loose }];
}
/**
 * One session (`sessionOnce`), tried again after 1 s, then 3 s, when bwrap could not set up the
 * sandbox of one of its calls ("Can't bind mount / on /", in bursts while other sandboxed suites
 * run: FOUNDATION §5a, as verify:codex-bots-offline does). Only that error triggers a retry, each
 * printed with the call that hit it; a sandbox that is really broken fails every time. `onRetry`
 * resets what the caller keeps across attempts (counters); the Bot folder stays as the earlier try
 * left it. The result holds only the last attempt's transcripts. With `retryCalls` (independent
 * calls, every card allowed: (w)'s 31 writes, where one try in a burst seldom has none hit) the
 * stub asks for just the failed call again instead.
 */
export async function session(label, options) {
  // A session after a check starts a new group (`unmounted`).
  if (unmounted.checked) Object.assign(unmounted, { labels: [], checked: false });
  const earlier = new Set();
  let run = await sessionOnce(label, options, earlier, 0);
  for (const [index, waitMs] of (options.retryCalls ? [] : [1_000, 3_000]).entries()) {
    const calls = bwrapMountCalls(run);
    if (calls.length === 0) break;
    for (const call of calls) say(`NOTE  ${label}: ${call.what} (${call.id}) could not start its sandbox, a transient bwrap failure and not this check's subject: ${call.error.slice(0, 160)}; the session is tried again in ${waitMs / 1000} s`);
    bwrapRetries.push(label);
    for (const file of run.fresh) earlier.add(file);
    await new Promise((resolve) => setTimeout(resolve, waitMs));
    if (options.onRetry) await options.onRetry();
    run = await sessionOnce(label, options, earlier, index + 1);
  }
  const left = bwrapMountCalls(run);
  if (left.length > 0) {
    say(`NOTE  ${label}: bwrap still could not mount after its retries (${left.map((call) => call.what).join("; ")}): the checks on it fail`);
    unmounted.labels.push(label);
  }
  return run;
}
/**
 * One session in its own Bot folder: `{ files, output, botDir, requests }` (its transcripts).
 * Print mode by default; with `sdk` (a permission callback, `(request) => decision`) the way T3's
 * claudeAgent runs it: stream-json in and out, permission prompts over stdio (`can_use_tool`
 * control requests, answered on stdin; `requests` lists them).
 */
async function sessionOnce(label, { settings, tool = null, tools = [], pathValue = SYSTEM_PATH, files = {}, beforeAnswer = null, sdk = null, prompt = "offline check", cliArgs = [], configDir = paths.claudeBotsDir, script = null, linger = 0, extraEnv = {}, folder = null, typedCwd = false, onSpawn = null, followUps = [], onTurnEnd = null, retryCalls = false, debugLog = false, witness = false }, earlier = new Set(), attempt = 0) {
  // `folder`: a Bot folder elsewhere (as T3 names it); `typedCwd`: start Claude in it as named, as T3 does, not resolved.
  const botDir = folder ?? path.join(layout.projectsDir, `offline-${label}`);
  // A retry leaves the folder as the earlier try left it: a file it changed must still fail the check.
  if (attempt === 0) {
    write(path.join(botDir, "CLAUDE.md"), "@AGENTS.md\n");
    write(path.join(botDir, "AGENTS.md"), "# OFFLINE BOT PERSONA epsilon\n");
    for (const [name, text] of Object.entries(files)) write(path.join(botDir, name), text);
  }
  // A session with its own config dir (the user's `~/.claude` stand-in) has no settings of ours
  // (null). Anything but null or a plain object throws, and so does a file that doesn't read back as
  // the JSON written: Claude would ignore it and run the session with no sandbox and no denies.
  writeSessionSettings(settingsFile, settings);
  // `witness` (a session meant to be sandboxed): one more Bash call, last, that writes outside
  // everything a sandboxed shell may write; `run.sandboxProblem` says whether that was refused.
  // Its file: in the launcher's control dir, which a sandboxed shell may never write (and the
  // settings deny by name on both systems), so only a missing sandbox lets it appear.
  const witnessFile = witness ? path.join(paths.controlDir, `witness-${label}${attempt > 0 ? `-retry${attempt}` : ""}`) : null;
  const witnessCall = witnessFile === null ? null : sandboxWitness(witnessFile);
  if (witnessCall !== null && (script !== null || tool !== null)) throw new Error(`${label}: a witness goes with \`tools\` only`);
  // "__BOT__" in a tool input stands for the session's Bot folder (resolved).
  const resolved = (entry) => (typeof entry === "function" ? (body) => JSON.parse(JSON.stringify(entry(body)).replaceAll("__BOT__", fs.realpathSync(botDir))) : JSON.parse(JSON.stringify(entry).replaceAll("__BOT__", fs.realpathSync(botDir))));
  if (script !== null) {
    stub.scripts.set(script.key, Array.isArray(script.turns) ? { turns: script.turns.map((steps) => steps.map(resolved)) } : script.steps.map(resolved));
    prompt = `SCRIPT-${script.key}`;
  } else {
    stub.tools = [...(tool === null ? tools : [typeof tool === "function" ? tool(botDir) : tool]), ...(witnessCall === null ? [] : [witnessCall.tool])].map(resolved);
    stub.beforeAnswer = beforeAnswer;
    stub.retryCalls = retryCalls;
    stub.serial += 1;
  }
  const tryTag = attempt > 0 ? `-retry${attempt}` : "";
  // `debugLog`: Claude's debug log even without --keep, for a check that reads what Claude says in it.
  const debugFile = values.keep || debugLog ? path.join(root, `debug-${label}${tryTag}.log`) : null;
  const debug = debugFile === null ? [] : ["--debug-file", debugFile];
  // Each call asked for again (`retryCalls`) is one more turn: room for two per call.
  const maxTurns = String(retryCalls ? 32 + 2 * tools.length : 32);
  const args = sdk
    ? ["--output-format", "stream-json", "--verbose", "--input-format", "stream-json", "--permission-prompt-tool", "stdio", "--max-turns", maxTurns]
    : ["-p", "offline check", "--output-format", "json", "--max-turns", maxTurns];
  // A Bot session's temp root is the instance's (TMPDIR and CLAUDE_CODE_TMPDIR, FOUNDATION §11j); a
  // session of another config dir (the user's own) uses the user's temp dir.
  const temps = configDir === paths.claudeBotsDir ? { ...instanceTemps } : { TMPDIR: userTmp };
  const extra = { ...temps, ...(values.keep ? { SRT_DEBUG: "1" } : {}), ...(sdk ? { CLAUDE_CODE_ENTRYPOINT: "sdk-ts" } : {}), ...extraEnv };
  // Where Claude puts the session's socket (`cc-socks/<pid>.sock`): its temp dir.
  socketDirs.set(label, path.join(extra.CLAUDE_CODE_TMPDIR ?? extra.TMPDIR ?? "/tmp", "cc-socks"));
  if (script === null) stub.bodies = [];
  // Transcripts of an earlier try of this session (bwrap could not mount) are left out.
  const transcripts = () => listTranscripts(configDir, { cwds: [botDir, fs.realpathSync(botDir)] }).filter(({ file }) => !earlier.has(file));
  const before = new Set(transcripts().map(({ file }) => file));
  const child = spawn(native.path, [...args, ...cliArgs.map((arg) => arg.replaceAll("__BOT__", fs.realpathSync(botDir))), ...debug], {
    cwd: typedCwd ? botDir : fs.realpathSync(botDir),
    env: offlineEnv({ pathValue, home: sessionHome, configDir, apiUrl, extra }),
    stdio: [sdk ? "pipe" : "ignore", "pipe", "pipe"],
  });
  pids.set(label, child.pid);
  // `onSpawn(child)`: e.g. a hook that writes a control request to its stdin, as T3 does between turns.
  if (onSpawn) onSpawn(child);
  let output = "";
  const requests = [];
  // `linger` (sdk only): keep the session open that long after its first result, as T3 does, so a
  // turn Claude starts on its own (a task notification) shows up as a second result. The wait
  // restarts while Claude is still writing (a turn of its own under way on a loaded host), up to
  // three times `linger` in all: only a quiet `linger` ends it.
  let resultCount = 0;
  let lingerTimer = null;
  let lingerSince = 0;
  const lingerEnd = () => child.stdin.end();
  // The permission mode Claude last reported (system init/status), for the T3-style reset between `followUps`.
  let liveMode = null;
  if (sdk) {
    let pending = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => {
      output += chunk;
      pending += chunk;
      if (lingerTimer !== null && Date.now() - lingerSince < 2 * linger) {
        clearTimeout(lingerTimer);
        lingerTimer = setTimeout(lingerEnd, linger);
      }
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
        if (message.type === "control_request" && message.request?.subtype === "can_use_tool") {
          requests.push({ tool: message.request.tool_name, input: message.request.input, suggestions: message.request.permission_suggestions ?? [], toolUseId: message.request.tool_use_id ?? null });
          // The answer may take a moment (an answerer that looks the call up first, as rulesAnswerer.mjs does).
          const requestId = message.request_id;
          void Promise.resolve(sdk(message.request)).then((decision) => {
            if (child.stdin.writable) child.stdin.write(`${JSON.stringify({ type: "control_response", response: { subtype: "success", request_id: requestId, response: decision } })}\n`);
          });
        } else if (message.type === "control_request") {
          child.stdin.write(`${JSON.stringify({ type: "control_response", response: { subtype: "success", request_id: message.request_id, response: {} } })}\n`);
        } else if (message.type === "result") {
          resultCount += 1;
          if (followUps.length >= resultCount) {
            // The next prompt the way T3 sends it: the live process back in the thread's mode first
            // (ClaudeAdapterV2.ts "Put the live process back in the thread's mode"), then the message.
            if (onTurnEnd) onTurnEnd(resultCount - 1);
            if (liveMode !== null && liveMode !== "default") {
              child.stdin.write(`${JSON.stringify({ type: "control_request", request_id: `t3-mode-${resultCount}`, request: { subtype: "set_permission_mode", mode: "default" } })}\n`);
              liveMode = "default";
            }
            child.stdin.write(`${JSON.stringify({ type: "user", message: { role: "user", content: followUps[resultCount - 1] }, parent_tool_use_id: null, session_id: "" })}\n`);
          } else if (linger > 0 && resultCount === 1) {
            lingerSince = Date.now();
            lingerTimer = setTimeout(lingerEnd, linger);
          } else if (linger === 0) child.stdin.end();
        } else if (message.type === "system" && typeof message.permissionMode === "string") {
          liveMode = message.permissionMode;
        }
      }
    });
    child.stdin.write(`${JSON.stringify({ type: "user", message: { role: "user", content: prompt }, parent_tool_use_id: null, session_id: "" })}\n`);
  } else {
    child.stdout.setEncoding("utf8").on("data", (chunk) => (output += chunk));
  }
  child.stderr.setEncoding("utf8").on("data", (chunk) => (output += chunk));
  const timer = setTimeout(() => child.kill("SIGKILL"), 90_000);
  await new Promise((resolve) => child.on("exit", resolve));
  clearTimeout(timer);
  if (lingerTimer !== null) clearTimeout(lingerTimer);
  if (values.keep) fs.writeFileSync(path.join(root, `out-${label}${tryTag}.txt`), output);
  const listed = transcripts();
  let sandboxProblem = null;
  if (witnessCall !== null) {
    const witnessed = listed.map(({ file }) => fs.readFileSync(file, "utf8")).join("\n");
    sandboxProblem = witnessCall.problem(fs.existsSync(witnessFile), witnessed);
    fs.rmSync(witnessFile, { force: true });
  }
  return { files: listed, fresh: listed.map(({ file }) => file).filter((file) => !before.has(file)), output, botDir, requests, bodies: script === null ? stub.bodies.join("\n") : "", results: resultCount, debugFile, sandboxProblem };
}
/** How long until Claude's record of tool call `toolUseId` is in the folder's transcripts (ms, polled every 10 ms), or null after 3 s. */
export async function rawRecordDelay(paths, folders, toolUseId) {
  const started = Date.now();
  for (;;) {
    if (findClaudeToolUse(paths.claudeBotsDir, { folders, toolUseId }).found) return Date.now() - started;
    if (Date.now() - started > 3000) return null;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
/** The print-mode result object (`--output-format json`) in a session's output, or null. */
export const resultOf = (output) => {
  for (const line of output.split("\n").reverse()) {
    if (!line.startsWith("{") || !line.includes('"permission_denials"')) continue;
    try {
      return JSON.parse(line);
    } catch {
      // not the result line
    }
  }
  return null;
};
export const withAllow = (settings, rules) => ({ ...settings, permissions: { ...settings.permissions, allow: [...(settings.permissions.allow ?? []), ...rules] } });
/** The settings with the Skill tool back on (skillOverrides is then what hides skills by name). */
export const skillsOn = (settings) => ({ ...settings, permissions: { ...settings.permissions, deny: settings.permissions.deny.filter((rule) => rule !== "Skill") } });
/** A session run with `debugLog` whose log holds Claude's word that it does not load nested skills (offlineSandbox.mjs). */
export const claudeRefusesNestedSkills = (run) => run.debugFile !== null && fs.existsSync(run.debugFile) && refusesNestedSkills(fs.readFileSync(run.debugFile, "utf8"));
export const NESTED_SKILLS_WHY = "this Claude does not load skills from a .claude/skills below the folder it started in, its own rule (its debug log: \"Skills in .claude/skills folders below the folder Claude Code started in ... will not load ... because sandboxed commands can write to those folders\")";
export const withAsk = (settings, rules) => ({ ...settings, permissions: { ...settings.permissions, ask: [...(settings.permissions.ask ?? []), ...rules] } });
/** T3's answer to a card ("Allow this session"): allow, with the suggested rules scoped to the session (T3 ClaudeAdapterV2 toSessionPermissionUpdates). */
export const allowForSession = (request) => ({
  behavior: "allow",
  updatedInput: request.input,
  updatedPermissions: ((request.permission_suggestions ?? []).length > 0 ? request.permission_suggestions : [{ type: "addRules", rules: [{ toolName: request.tool_name }], behavior: "allow" }]).map((suggestion) => ({
    ...suggestion,
    destination: "session",
  })),
});
export const allowOnce = (request) => ({ behavior: "allow", updatedInput: request.input });
export const decline = () => ({ behavior: "deny", message: "User declined tool execution." });
export const toolResults = (files) =>
  files.flatMap(({ file }) =>
    fs
      .readFileSync(file, "utf8")
      .split("\n")
      .filter((line) => line.includes('"tool_result"'))
      .flatMap((line) => JSON.parse(line).message?.content ?? [])
      // A call bwrap could not start that the stub asked for again (`retryCalls`): its retry's result counts.
      .filter((block) => block?.type === "tool_result" && !stub.superseded.has(block.tool_use_id))
      // A sandbox witness's own result (sessionOnce `witness`) is never a check's.
      .filter((block) => !JSON.stringify(block.content ?? "").includes(SANDBOX_WITNESS)),
  );

export const checks = [];
export const check = (id, name, ok, detail = "") => {
  unmounted.checked = true;
  // A session it reads could not run some call at all (bwrap could not mount, after retries): no verdict either way.
  if (unmounted.labels.length > 0) {
    ok = false;
    detail = `${detail ? `${detail}; ` : ""}bwrap could not mount in ${unmounted.labels.join(", ")} after its retries, so this says nothing`;
  }
  checks.push({ id, name, ok, detail });
  say(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` (${detail})` : ""}`);
};
/**
 * A check that tests a mechanism this platform does not have (macOS: bubblewrap's mounts and
 * namespaces, the tools dir): printed N/A with the reason, never counted as passed (the summary
 * and `--json`'s `notApplicable` list them apart).
 */
export const notApplicable = [];
export const na = (id, name, reason) => {
  notApplicable.push({ id, name, reason });
  say(`N/A   ${name} (${reason})`);
};
