// What scripts/qa/calm-shots.ts takes and what its private launcher starts with, apart from the
// script so its tests can read both without a stack: the flags its parser accepts (its --help must
// name each one) and the environment it gives the launcher.
import { hostSetting } from "./hostSettings.mjs";

/** calm-shots.ts's flags, as parseArgs takes them. */
export const CALM_SHOTS_OPTIONS = Object.freeze(/** @type {const} */ ({
  out: { type: "string" },
  "t3-port": { type: "string", default: "4615" },
  "control-port": { type: "string", default: "4616" },
  "web-port": { type: "string", default: "5015" },
  keep: { type: "boolean", default: false },
  widths: { type: "string" },
  "text-size": { type: "string" },
  baseline: { type: "string" },
  surfaces: { type: "string" },
  themes: { type: "string", default: "dark,light" },
  audit: { type: "boolean", default: false },
  strict: { type: "boolean", default: false },
  dialogs: { type: "boolean", default: false },
  "self-check": { type: "boolean", default: false },
  help: { type: "boolean", short: "h", default: false },
}));

/** The caller's settings the private launcher keeps: the download cache (the pinned server, Executor, the glibc compat), so a run reuses what the caller fetched. */
export const KEPT_SETTINGS = Object.freeze(["OPEN_BOTS_CACHE_DIR"]);
/**
 * This host's protections, which only ever tighten what a Bot may do (docs/dev/environment.md): its
 * own secret dirs read-denied to Bots, other live T3 installs the launcher refuses and Bots never
 * write, MCP servers the host slips into every session denied by name. The private launcher has a
 * home of its own (ownHome.mjs); it keeps each all the same, from the caller's environment or else from the
 * caller's host.env (where a host usually keeps them; the run's own state dir has none).
 */
export const KEPT_PROTECTIONS = Object.freeze(["OPEN_BOTS_SECRET_DIRS", "OPEN_BOTS_LIVE_T3_DIRS", "OPEN_BOTS_DENY_MCP"]);

/**
 * The private launcher's environment: the caller's, without another install's state or ports and
 * without model routing (Bots run on the fake agent only), so no `OPEN_BOTS_*` setting of the caller
 * but KEPT_SETTINGS and KEPT_PROTECTIONS (`host(name, base)` reads one the environment lacks from
 * host.env); `bin` (the stand-in hostnamectl) first on PATH, `state` as the dev root, and this
 * run's ports.
 */
export function calmShotsEnv(base, { bin, state, ports, host = hostSetting }) {
  const env = {};
  for (const [name, value] of Object.entries(base)) {
    if (/^(OPEN_BOTS_|ANTHROPIC_|CLAUDE_CODE_USE_|AWS_)|^(CLAUDE_CONFIG_DIR|CODEX_HOME)$/.test(name) && !KEPT_SETTINGS.includes(name)) continue;
    env[name] = value;
  }
  for (const name of KEPT_PROTECTIONS) {
    const value = host(name, base);
    if (typeof value === "string" && value !== "") env[name] = value;
  }
  Object.assign(env, {
    PATH: `${bin}:${base.PATH ?? "/usr/bin:/bin"}`,
    OPEN_BOTS_DEV: "1",
    // The room host reads no fake seat turn's tokens, so without it a room pauses after two turns.
    OPEN_BOTS_DEV_ROOM_ESTIMATED_IN_ROW: "1000",
    OPEN_BOTS_DEV_DIR: state,
    OPEN_BOTS_SERVER_PORT: ports.t3,
    OPEN_BOTS_CONTROL_PORT: ports.control,
    OPEN_BOTS_WEB_PORT: ports.web,
  });
  return env;
}
