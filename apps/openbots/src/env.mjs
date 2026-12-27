// The one list of environment variables we never pass to processes we start
// (the launcher's T3 server and supervisor, and every repo script via
// scripts/lib/common.mjs).
//
// Agents driving this repo usually run *inside* the user's live T3, which
// exports NODE_PATH (pointing at the live runtime's node_modules), T3CODE_*
// settings and Claude Code session plumbing (messaging socket, session ids).
// Inherited by our server or by a `claude` it spawns, those would resolve
// modules from, or talk to, the live install. Model routing variables
// (ANTHROPIC_*, AWS_*, CLAUDE_CODE_USE_*) are kept on purpose.

export const SCRUBBED_ENV_PATTERNS = Object.freeze([
  /^NODE_PATH$/,
  /^NODE_OPTIONS$/,
  /^LD_PRELOAD$/,
  /^T3CODE_/,
  /^VITE_/,
  /^CLAUDECODE$/,
  /^CLAUDE_PID$/,
  /^CLAUDE_EFFORT$/,
  /^CLAUDE_AGENT_SDK_VERSION$/,
  /^CLAUDE_CODE_(SESSION_ID|CHILD_SESSION|SESSION_ATTENDED|MESSAGING_SOCKET|MESSAGING_TOKEN|ENTRYPOINT|EXECPATH)$/,
  /^AI_AGENT$/,
  // Another OpenBots' mark (stuckHelpers.mjs): this one's processes are not that server's.
  /^OPEN_BOTS_SERVER_MARK$/,
]);

/**
 * The Node a program the launcher hands to someone else runs on (an MCP server's or a hook's
 * command, the Bots' `node`): `$OPEN_BOTS_NODE` when the launcher runs on the desktop app's
 * Electron (install.mjs writeNodeShim: a `node` that sets ELECTRON_RUN_AS_NODE itself, since Claude
 * and T3 drop that variable from their children), else this process's own binary.
 */
export const nodeCommand = (env = process.env) => (typeof env.OPEN_BOTS_NODE === "string" && env.OPEN_BOTS_NODE !== "" ? env.OPEN_BOTS_NODE : process.execPath);

export function isScrubbedEnvKey(key) {
  return SCRUBBED_ENV_PATTERNS.some((pattern) => pattern.test(key));
}

/** A copy of `source` without scrubbed keys, then `extra` on top (extra always wins). */
export function cleanEnv(extra = {}, source = process.env) {
  const env = {};
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined || isScrubbedEnvKey(key)) continue;
    env[key] = value;
  }
  return { ...env, ...extra };
}

/**
 * What the server runs with (supervisor.mjs), and so what every provider CLI it starts begins from:
 * cleanEnv without `ELECTRON_RUN_AS_NODE`, which is for the programs that run the desktop app's
 * binary (set per child, as T3 does): never the server's, or a Bot's Electron program would start
 * as Node.
 */
export function serverEnv(extra = {}, source = process.env) {
  const { ELECTRON_RUN_AS_NODE: _electron, ...env } = cleanEnv(extra, source);
  return env;
}

/**
 * The variables a person sets, each with the older name it replaces. Both names keep working;
 * help text and errors say the new one. Set to two different values, they are refused rather
 * than one silently winning (a QA script that sets the old name must not reach the install a
 * shell's new one points at).
 */
export const ENV_ALIASES = Object.freeze({
  OPEN_BOTS_SERVER_PORT: "OPEN_BOTS_T3_PORT",
  OPEN_BOTS_SERVER_HOME: "OPEN_BOTS_T3_HOME",
});

/**
 * `{ name, value }` for a variable set under its name or its older one (ENV_ALIASES; an empty
 * value is unset), or null. Throws when both are set and `same` says they differ.
 */
export function aliasedEnv(env, name, { same = (a, b) => a === b } = {}) {
  const legacy = ENV_ALIASES[name];
  const value = env[name] ? env[name] : null;
  const old = legacy && env[legacy] ? env[legacy] : null;
  if (value !== null && old !== null && !same(value, old)) {
    // Its status word (statusWords.mjs) as a field: env.mjs imports nothing.
    throw Object.assign(new Error(`${name}=${value} and ${legacy}=${old} disagree; ${legacy} is its older name: unset one of them`), { word: "BAD_SETTING" });
  }
  if (value !== null) return { name, value };
  return old !== null ? { name: legacy, value: old } : null;
}
