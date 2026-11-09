// The T3 guard's launcher side (index.mjs): the `POST /v1/t3-guard` handler, its own bearer token,
// the hook entry the bots settings carry, and the probe that must pass before any guarded tool
// leaves the deny list.
//
// The token (`<control>/t3-guard-token`, 0600) is the hook's only credential: the server gives it
// the `t3-guard` scope and nothing else, never from a browser or a remote request, and no phone or
// device ever holds that scope. The control dir is read- and write-denied to every Bot, while the
// hook runs as Claude's own child, outside the Bash sandbox, so it can read the file.
import { spawn } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { readEndpoints } from "../endpoints.mjs";
import { ensureRoot, readManaged, writeManaged } from "../fsguard.mjs";
import { loadPermissionsKit, recordLevelUse } from "../permissions.mjs";
import { createGuardContext } from "./context.mjs";
import { decide, GROUPS, groupOf } from "./index.mjs";

export const GUARD_TOKEN_FILE = "t3-guard-token";
export const GUARD_SCOPE = "t3-guard";
/** The credential the hook presents holds this scope alone. */
export const GUARD_SCOPES = Object.freeze([GUARD_SCOPE]);
export const GUARD_ROUTE_SCOPES = Object.freeze({ "POST /v1/t3-guard": GUARD_SCOPE });
/** Claude's own timeout for the hook, in seconds; the script gives up long before (t3GuardHook.mjs). */
export const HOOK_TIMEOUT_S = 30;
/** Claude's hook input can carry a page of up to 512 KB (html_render) and more as JSON. */
export const MAX_HOOK_INPUT_BYTES = 8 * 1024 * 1024;
export const HOOK_SCRIPT = fileURLToPath(new URL("../t3GuardHook.mjs", import.meta.url));
/** The bots settings' PreToolUse matcher: every T3 tool, so a tool the deny list missed is still refused. */
export const HOOK_MATCHER = "mcp__t3-code__.*";
const TOOL_NAME = /^mcp__t3-code__([a-z0-9_]{1,64})$/;
const PROBE_NONCE = /^[A-Za-z0-9_-]{16,64}$/;
/** Where Claude reads managed settings (they can turn every hook of ours off: the guard is then missing). */
export const MANAGED_SETTINGS = Object.freeze({
  darwin: ["/Library/Application Support/ClaudeCode/managed-settings.json", "/Library/Application Support/ClaudeCode/managed-settings.d"],
  linux: ["/etc/claude-code/managed-settings.json", "/etc/claude-code/managed-settings.d"],
});

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const deny = (reason) => ({ decision: "deny", reason });
const quote = (word) => `'${String(word).replaceAll("'", "'\\''")}'`;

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

/** A managed setting that keeps our hook from running (`disableAllHooks`, `allowManagedHooksOnly`), or null. */
export function managedHooksProblem({ platform = process.platform, locations = MANAGED_SETTINGS[platform] ?? [] } = {}) {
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
      if (value?.disableAllHooks === true) return `${file} turns every hook off (disableAllHooks)`;
      if (value?.allowManagedHooksOnly === true) return `${file} runs only managed hooks (allowManagedHooksOnly)`;
    }
  }
  return null;
}

/** The project settings Claude reads in a session's folder: either can turn every user hook off. */
export const FOLDER_SETTINGS = Object.freeze([".claude/settings.json", ".claude/settings.local.json"]);

/**
 * A Bot or seat folder whose own settings turn hooks off (`disableAllHooks`, measured on 2.1.319:
 * the guard's hook then never runs), or that can't be read or is a link: a problem naming it, or
 * null. The launcher drops the key from the settings.json it writes (botFolderSettings.mjs);
 * settings.local.json is nobody's but the owner's, so its key makes the guard missing.
 */
export function folderHooksProblem(folders) {
  for (const folder of folders) {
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
        // Claude ignores a file it can't parse, so it can't turn hooks off either.
        continue;
      }
      if (value?.disableAllHooks === true) return `${file} turns every hook off (disableAllHooks)`;
    }
  }
  return null;
}

/**
 * What the bots settings carry for the guard: `{ hook, problem }`. `hook` is the PreToolUse entry
 * (`{ matcher, hooks: [{ type, command, timeout }] }`), or null when it can't be installed
 * (`problem` says why: no script, no node, a managed setting that turns our hooks off).
 */
export function t3GuardInstall(paths, { node = process.execPath, script = HOOK_SCRIPT, managedProblem = managedHooksProblem } = {}) {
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
  const command = `${[fs.realpathSync(node), fs.realpathSync(script), url, path.join(paths.controlDir, GUARD_TOKEN_FILE)].map(quote).join(" ")} || exit 2`;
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
 * `allowed`: the bare T3 tools that run with no guard verdict (botsSettings' T3_ALLOWED_TOOLS);
 * every other tool must belong to a group (`groups`), or it is denied. A level's "run" of anything
 * but a read is recorded (permissions.mjs recordLevelUse), keyed by the call's tool_use_id.
 */
export function createT3Guard({ paths, shell, allowed, groups = GROUPS, context = createGuardContext({ paths, shell }), permissions = loadPermissionsKit, recordUse = (use) => recordLevelUse(paths, use), log = () => {} }) {
  const open = new Set(allowed);
  async function handle(body) {
    const parsed = parseHookInput(body);
    if (!parsed.ok) return deny(parsed.reason);
    const { call } = parsed;
    if (call.probe !== null) return deny(`probe ${call.probe}`);
    if (open.has(call.tool)) return { decision: "none" };
    if (groupOf(call.tool, groups) === null) return deny(`${call.tool} is not open to Bots`);
    let resolved;
    try {
      resolved = await context.resolve(call);
    } catch (error) {
      log(`t3 guard: ${call.tool}: context failed (${error?.message ?? error})`);
      return deny("OpenBots couldn't tell which Bot is calling");
    }
    if (!resolved.ok) return deny(resolved.reason);
    const { ctx } = resolved;
    const verdict = await decide(call, ctx, { permissions: await permissions(), groups });
    if (verdict.decision === "none" && verdict.action !== "read") {
      try {
        recordUse({ botId: ctx.botId, level: ctx.level, action: verdict.action, threadId: ctx.threadId, requestId: call.toolUseId, summary: call.tool });
      } catch (error) {
        log(`t3 guard: ${call.tool}: its use couldn't be recorded (${error?.message ?? error})`);
        return deny("OpenBots couldn't record this call");
      }
    }
    return verdict;
  }
  return { handle };
}
