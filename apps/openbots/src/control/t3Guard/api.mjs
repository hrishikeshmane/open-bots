// The T3 guard's launcher side (index.mjs): the `POST /v1/t3-guard` handler, its own bearer token,
// the hook entry the bots settings carry, and the probe that must pass before any guarded tool
// leaves the deny list.
//
// The token (`<control>/t3-guard-token`, 0600) is the hook's only credential: the server gives it
// the `t3-guard` scope and nothing else, never from a browser or a remote request, and no phone or
// device ever holds that scope. The control dir is read- and write-denied to every Bot, while the
// hook runs as Claude's own child, outside the Bash sandbox, so it can read the file. The hook never
// sends the token itself: it presents `guardBearer(token)` and checks the route's `mac`, keyed by
// `guardMacKey(token)`, over its own nonce and the verdict, so whatever else answers on the control
// port (a squatter after a launcher crash) learns no key and can't answer `none` (security review F4).
import { execFileSync, spawn } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { nodeCommand } from "../../env.mjs";
import { readEndpoints } from "../endpoints.mjs";
import { ensureRoot, readManaged, writeManaged } from "../fsguard.mjs";
import { loadPermissionsKit, recordLevelUse } from "../permissions.mjs";
import { createGuardContext } from "./context.mjs";
import { decide, GROUPS, groupOf, namesEnvironment } from "./index.mjs";

export const GUARD_TOKEN_FILE = "t3-guard-token";
export const GUARD_SCOPE = "t3-guard";
/** The credential the hook presents holds this scope alone. */
export const GUARD_SCOPES = Object.freeze([GUARD_SCOPE]);
export const GUARD_ROUTE_SCOPES = Object.freeze({ "POST /v1/t3-guard": GUARD_SCOPE });
/**
 * Claude's own timeout for the hook, in seconds. A hook Claude times out is non-blocking (the call
 * runs), so Claude must never be the one to give up: the script exits 2 at its own 3 s deadline
 * once node runs (t3GuardHook.mjs), and this covers node's start on a loaded machine (security
 * review F1: at 30 s a busy host could outwait it).
 */
export const HOOK_TIMEOUT_S = 600;
/** Claude's hook input can carry a page of up to 512 KB (html_render) and more as JSON. */
export const MAX_HOOK_INPUT_BYTES = 8 * 1024 * 1024;
export const HOOK_SCRIPT = fileURLToPath(new URL("../t3GuardHook.mjs", import.meta.url));
/** The bots settings' PreToolUse matcher: every T3 tool, so a tool the deny list missed is still refused. */
export const HOOK_MATCHER = "mcp__t3-code__.*";
const TOOL_NAME = /^mcp__t3-code__([a-z0-9_]{1,64})$/;
const PROBE_NONCE = /^[A-Za-z0-9_-]{16,64}$/;
/** The hook's per-call nonce header: the route's `mac` covers it, so no answer can be replayed. */
export const NONCE_HEADER = "x-openbots-guard-nonce";
const NONCE = /^[A-Za-z0-9_-]{22,64}$/;
/** Where Claude reads managed settings (they can turn every hook of ours off: the guard is then missing). */
export const MANAGED_SETTINGS = Object.freeze({
  darwin: ["/Library/Application Support/ClaudeCode/managed-settings.json", "/Library/Application Support/ClaudeCode/managed-settings.d"],
  linux: ["/etc/claude-code/managed-settings.json", "/etc/claude-code/managed-settings.d"],
});
/** macOS MDM managed preferences (Claude's `com.anthropic.claudecode` domain), machine-wide and the user's. */
export const MANAGED_PLISTS = Object.freeze({
  darwin: ["/Library/Managed Preferences/com.anthropic.claudecode.plist", path.join("/Library/Managed Preferences", os.userInfo().username, "com.anthropic.claudecode.plist")],
});
/** Claude's cache of the org's remote settings, in the config dir (T3 reads it too: ClaudeAdapterV2.ts). */
export const REMOTE_SETTINGS_FILE = "remote-settings.json";
/**
 * How long an admitted call of a capped tool (a group's CAPPED_TOOLS) counts against the Bot's
 * caps, by its tool_use_id: long enough for T3 to show the work it started, short enough that an
 * owner's declined card frees its place soon.
 */
export const RESERVATION_TTL_MS = 60_000;
/** A capped check waits this long at most for the one before it: by then that call's hook gave up (exit 2), so it never runs. */
export const SERIAL_WAIT_MS = 5_000;

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const deny = (reason) => ({ decision: "deny", reason });
const quote = (word) => `'${String(word).replaceAll("'", "'\\''")}'`;

const derive = (token, label) => crypto.createHmac("sha256", token).update(label).digest("base64url");
/** What the hook presents as its bearer: derived, so the route's MAC key never leaves the hook. */
export const guardBearer = (token) => derive(token, "openbots t3-guard bearer");
export const guardMacKey = (token) => derive(token, "openbots t3-guard verdict");
/** The MAC over what the hook acts on: its nonce, the decision and the reason (t3GuardHook.mjs checks it). */
export const verdictMac = (token, nonce, verdict) => crypto.createHmac("sha256", guardMacKey(token)).update(JSON.stringify([nonce, verdict.decision, verdict.reason ?? null])).digest("base64url");

/** The route's answer to the hook: the verdict with its `mac`, or a deny with none when the nonce is missing (the hook exits 2). */
export function signVerdict(token, nonce, verdict) {
  if (typeof nonce !== "string" || !NONCE.test(nonce)) return deny("the guard's request had no nonce");
  return { ...verdict, mac: verdictMac(token, nonce, verdict) };
}

export function readGuardToken(controlDir) {
  const raw = readManaged(controlDir, [GUARD_TOKEN_FILE], { maxBytes: 1024 });
  const token = raw?.toString("utf8").trim() ?? "";
  return token.length >= 32 ? token : null;
}

/** The existing guard token, or a new 256-bit one. */
export function ensureGuardToken(controlDir) {
  ensureRoot(controlDir);
  const existing = readGuardToken(controlDir);
  if (existing) return existing;
  const token = crypto.randomBytes(32).toString("base64url");
  writeManaged(controlDir, [GUARD_TOKEN_FILE], `${token}\n`, { mode: 0o600 });
  return token;
}

const hooksOff = (file, value) => {
  if (value?.disableAllHooks === true) return `${file} turns every hook off (disableAllHooks)`;
  if (value?.allowManagedHooksOnly === true) return `${file} runs only managed hooks (allowManagedHooksOnly)`;
  return null;
};

/** A plist as JSON (macOS plutil), or throws: one plutil can't convert is unreadable. */
const plistJson = (file) => JSON.parse(execFileSync("/usr/bin/plutil", ["-convert", "json", "-o", "-", file], { encoding: "utf8", timeout: 5_000, stdio: ["ignore", "pipe", "ignore"] }));

/**
 * A managed setting that keeps our hook from running (`disableAllHooks`, `allowManagedHooksOnly`),
 * or null. `locations`: managed JSON files and drop-in dirs, and Claude's remote-settings cache;
 * `plists`: MDM managed preferences. One that exists but can't be read is a problem too.
 */
export function managedHooksProblem({ platform = process.platform, locations = MANAGED_SETTINGS[platform] ?? [], plists = MANAGED_PLISTS[platform] ?? [], readPlist = plistJson } = {}) {
  for (const plist of plists) {
    try {
      fs.statSync(plist);
    } catch (error) {
      if (error?.code === "ENOENT") continue;
      return `${plist} can't be read (${error?.code ?? error?.message})`;
    }
    let value;
    try {
      value = readPlist(plist);
    } catch {
      return `${plist} can't be read`;
    }
    const problem = hooksOff(plist, value);
    if (problem !== null) return problem;
  }
  for (const location of locations) {
    let files = [location];
    try {
      if (fs.statSync(location).isDirectory()) files = fs.readdirSync(location).filter((name) => name.endsWith(".json")).map((name) => path.join(location, name));
    } catch (error) {
      if (error?.code === "ENOENT") continue;
      return `${location} can't be read (${error?.code ?? error?.message})`;
    }
    for (const file of files) {
      let value;
      try {
        value = JSON.parse(fs.readFileSync(file, "utf8"));
      } catch (error) {
        return `${file} can't be read (${error?.code ?? "not JSON"})`;
      }
      const problem = hooksOff(file, value);
      if (problem !== null) return problem;
    }
  }
  return null;
}

/** The project settings Claude reads in a session's folder: either can turn every user hook off. */
export const FOLDER_SETTINGS = Object.freeze([".claude/settings.json", ".claude/settings.local.json"]);

/**
 * A Bot or seat folder whose own settings turn hooks off (`disableAllHooks`, measured on 2.1.319:
 * the guard's hook then never runs), or that can't be read, doesn't parse, or is a link: a problem
 * naming it, or null. The launcher drops the key from the settings.json it writes
 * (botFolderSettings.mjs); settings.local.json is nobody's but the owner's, so its key makes the
 * guard missing. `<folder>/.claude` must be a plain dir: on Linux the sandbox's write deny on it
 * binds only to a path that exists (security review F5), and the launcher makes it for every folder.
 */
export function folderHooksProblem(folders) {
  for (const folder of folders) {
    const dir = path.join(folder, ".claude");
    let dirStat;
    try {
      dirStat = fs.lstatSync(dir);
    } catch (error) {
      return error?.code === "ENOENT" ? `${dir} is missing` : `${dir} can't be read`;
    }
    if (!dirStat.isDirectory()) return `${dir} is not a plain directory`;
    for (const name of FOLDER_SETTINGS) {
      const file = path.join(folder, name);
      let stat;
      try {
        stat = fs.lstatSync(file);
      } catch (error) {
        if (error?.code === "ENOENT" || error?.code === "ENOTDIR") continue;
        return `${file} can't be read`;
      }
      if (!stat.isFile() || stat.size > 2 * 1024 * 1024) return `${file} is not a plain file`;
      let value;
      try {
        value = JSON.parse(fs.readFileSync(file, "utf8"));
      } catch {
        // Claude's loader may read what JSON.parse can't (security review F3): fail closed.
        return `${file} doesn't parse`;
      }
      if (value?.disableAllHooks === true) return `${file} turns every hook off (disableAllHooks)`;
    }
  }
  return null;
}

/**
 * What the bots settings carry for the guard: `{ hook, problem }`. `hook` is the PreToolUse entry
 * (`{ matcher, hooks: [{ type, command, timeout }] }`), or null when it can't be installed
 * (`problem` says why: no script, no node, a managed or remote setting that turns our hooks off).
 * The command clears NODE_OPTIONS and NODE_PATH: the hook runs with Claude's environment, and a
 * `--require` there would run before the script (security review F8).
 */
export function t3GuardInstall(paths, { node = nodeCommand(), script = HOOK_SCRIPT, managedProblem = () => managedHooksProblem({ locations: [...(MANAGED_SETTINGS[process.platform] ?? []), path.join(paths.claudeBotsDir, REMOTE_SETTINGS_FILE)] }) } = {}) {
  const missing = (problem) => ({ hook: null, problem });
  const plainFile = (file) => {
    try {
      return fs.statSync(file).isFile();
    } catch {
      return false;
    }
  };
  if (!plainFile(script)) return missing(`the hook script ${script} is missing`);
  if (!plainFile(node)) return missing(`node (${node}) is missing`);
  const blocked = managedProblem();
  if (blocked !== null) return missing(blocked);
  try {
    ensureGuardToken(paths.controlDir);
  } catch (error) {
    return missing(`no guard token (${error?.message ?? error})`);
  }
  const url = `${readEndpoints(paths).control}/v1/t3-guard`;
  const command = `NODE_OPTIONS= NODE_PATH= ${[fs.realpathSync(node), fs.realpathSync(script), url, path.join(paths.controlDir, GUARD_TOKEN_FILE)].map(quote).join(" ")} || exit 2`;
  return { hook: { matcher: HOOK_MATCHER, hooks: [{ type: "command", command, timeout: HOOK_TIMEOUT_S }] }, problem: null };
}

/** A PreToolUse entry this launcher wrote (its command runs t3GuardHook.mjs). */
export const isGuardHookEntry = (entry) => isRecord(entry) && Array.isArray(entry.hooks) && entry.hooks.some((hook) => typeof hook?.command === "string" && hook.command.includes("t3GuardHook.mjs"));

/**
 * Runs the hook command as Claude would (`sh -c`, the call on stdin) with a probe call the route
 * refuses by name: `{ ok, command, at, detail }`. Passes only when the route itself answered (its
 * reason carries the nonce), so a hook that merely fails closed is no pass.
 */
export async function probeT3Guard(hook, { timeoutMs = 10_000 } = {}) {
  const at = new Date().toISOString();
  const command = hook?.hooks?.[0]?.command ?? null;
  if (typeof command !== "string") return { ok: false, command, at, detail: "no hook entry" };
  const nonce = crypto.randomBytes(18).toString("base64url");
  const input = { hook_event_name: "PreToolUse", tool_name: "mcp__t3-code__openbots_guard_probe", tool_input: {}, session_id: crypto.randomUUID(), cwd: "/", openbots_probe: nonce };
  return new Promise((resolve) => {
    const child = spawn("/bin/sh", ["-c", command], { stdio: ["pipe", "pipe", "pipe"] });
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
    child.stdout.resume();
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ ok: false, command, at, detail: error.message });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const answered = stderr.includes(`probe ${nonce}`);
      resolve({ ok: code === 2 && answered, command, at, detail: answered ? `exit ${code}` : `exit ${code}: ${stderr.trim().slice(0, 200) || "no answer from the guard"}` });
    });
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify(input));
  });
}

/**
 * The calls of capped tools the guard let through lately, per Bot, keyed by tool_use_id: a group
 * counts them with its own (index.mjs `ctx.reserved`), since Claude runs one message's calls in
 * parallel and T3 shows none of them yet. `serial(botId, fn)` runs one capped check at a time per
 * Bot, so each sees the places the ones before it took.
 */
export function createReservations({ now = Date.now, ttlMs = RESERVATION_TTL_MS, waitMs = SERIAL_WAIT_MS } = {}) {
  const byBot = new Map();
  const tails = new Map();
  function current(botId) {
    const entries = byBot.get(botId);
    if (entries === undefined) return new Map();
    for (const [id, entry] of entries) if (now() - entry.at >= ttlMs) entries.delete(id);
    if (entries.size === 0) byBot.delete(botId);
    return entries;
  }
  return {
    count: (botId, tool, except = null) => [...current(botId)].filter(([id, entry]) => entry.tool === tool && id !== except).length,
    add(botId, id, tool) {
      if (!byBot.has(botId)) byBot.set(botId, new Map());
      byBot.get(botId).set(id ?? crypto.randomUUID(), { tool, at: now() });
    },
    async serial(botId, fn) {
      const before = tails.get(botId) ?? Promise.resolve();
      let timer;
      const waited = Promise.race([before, new Promise((resolve) => (timer = setTimeout(resolve, waitMs)))]).finally(() => clearTimeout(timer));
      let release;
      const gate = new Promise((resolve) => (release = resolve));
      // The next caller waits for this one, or for this one's own bounded wait: a hung check delays one caller, never all.
      const tail = waited.then(() => gate);
      tails.set(botId, tail);
      await waited;
      try {
        return await fn();
      } finally {
        release();
        if (tails.get(botId) === tail) tails.delete(botId);
      }
    },
  };
}

/**
 * Claude's hook input, parsed at the boundary: `{ ok: true, call }` or `{ ok: false, reason }`.
 * `call`: `{ tool, input, sessionId, cwd, toolUseId, agentId, probe }`.
 */
export function parseHookInput(body) {
  const no = (reason) => ({ ok: false, reason });
  if (!isRecord(body)) return no("the call could not be read");
  const name = typeof body.tool_name === "string" ? TOOL_NAME.exec(body.tool_name) : null;
  if (name === null) return no("not a T3 tool");
  if (!isRecord(body.tool_input)) return no("the call's input could not be read");
  const optional = (value) => (typeof value === "string" && value.length <= 200 ? value : null);
  return {
    ok: true,
    call: {
      tool: name[1],
      input: body.tool_input,
      sessionId: typeof body.session_id === "string" ? body.session_id : "",
      cwd: typeof body.cwd === "string" && body.cwd.length <= 4096 ? body.cwd : "",
      toolUseId: optional(body.tool_use_id),
      agentId: optional(body.agent_id),
      probe: typeof body.openbots_probe === "string" && PROBE_NONCE.test(body.openbots_probe) ? body.openbots_probe : null,
    },
  };
}

/**
 * The route's logic: `handle(body)` → `{ decision: "deny" | "ask" | "none", reason?, action? }`.
 * `allowed`: the bare T3 tools that run with no guard verdict (botsSettings' T3_ALLOWED_TOOLS), but
 * never on another machine: a call that names an `environmentId` is denied there as everywhere;
 * every other tool must belong to a group (`groups`), or it is denied. A level's "run" of anything
 * but a read is recorded (permissions.mjs recordLevelUse), keyed by the call's tool_use_id. A call
 * of a group's CAPPED_TOOLS is checked one at a time per Bot and, unless denied, reserved
 * (`createReservations`).
 */
export function createT3Guard({ paths, shell, allowed, groups = GROUPS, context = createGuardContext({ paths, shell }), permissions = loadPermissionsKit, recordUse = (use) => recordLevelUse(paths, use), reservations = createReservations(), log = () => {} }) {
  const open = new Set(allowed);
  async function handle(body) {
    const parsed = parseHookInput(body);
    if (!parsed.ok) return deny(parsed.reason);
    const { call } = parsed;
    if (call.probe !== null) return deny(`probe ${call.probe}`);
    if (open.has(call.tool)) return namesEnvironment(call.input) ? deny(`${call.tool}: a Bot can't reach another machine`) : { decision: "none" };
    if (groupOf(call.tool, groups) === null) return deny(`${call.tool} is not open to Bots`);
    let resolved;
    try {
      resolved = await context.resolve(call);
    } catch (error) {
      log(`t3 guard: ${call.tool}: context failed (${error?.message ?? error})`);
      return deny("OpenBots couldn't tell which Bot is calling");
    }
    if (!resolved.ok) return deny(resolved.reason);
    const ctx = Object.freeze({ ...resolved.ctx, reserved: (tool) => reservations.count(resolved.ctx.botId, tool, call.toolUseId) });
    const capped = (groupOf(call.tool, groups).CAPPED_TOOLS ?? []).includes(call.tool);
    const admit = async () => {
      const verdict = await decide(call, ctx, { permissions: await permissions(), groups });
      if (verdict.decision === "none" && verdict.action !== "read") {
        try {
          recordUse({ botId: ctx.botId, level: ctx.level, action: verdict.action, threadId: ctx.threadId, requestId: call.toolUseId, summary: call.tool });
        } catch (error) {
          log(`t3 guard: ${call.tool}: its use couldn't be recorded (${error?.message ?? error})`);
          return deny("OpenBots couldn't record this call");
        }
      }
      if (capped && verdict.decision !== "deny") reservations.add(ctx.botId, call.toolUseId, call.tool);
      return verdict;
    };
    return capped ? reservations.serial(ctx.botId, admit) : admit();
  }
  return { handle };
}
