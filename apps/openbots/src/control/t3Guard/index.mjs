// The T3 guard (B-DESIGN §3 "The guard"): a Claude Code PreToolUse hook on every `mcp__t3-code__*`
// call of a claude-bots session (../t3GuardHook.mjs) posts the call to the launcher's
// `POST /v1/t3-guard` (api.mjs), which finds the calling Bot, thread and run (context.mjs) and
// answers `deny`, `ask` (T3's own card goes to the owner) or `none` (T3's own
// `allowedTools: ["mcp__t3-code__*"]` runs it). No allow is ever answered or written.
//
// Fail closed, measured on Claude Code 2.1.302 and 2.1.319 (S0 probes):
//   - a hook `allow` does NOT override a settings `ask` rule (the card still shows), so a guarded
//     tool sits on no rule at all and the hook alone stands between it and T3;
//   - a hook that exits 1, prints garbage, times out, or whose binary is missing is non-blocking:
//     the call RUNS. So the hook command ends `|| exit 2` (Claude runs it through a shell: a
//     missing node or a crash then blocks), the script keeps its own deadline far below Claude's
//     timeout, and exits 2 on every path but a well-formed `ask` or `none` from the route;
//   - a settings deny wins before any hook runs: a guarded tool stays denied unless the hook entry
//     is written and its probe answered (botsSettings.mjs `t3Guard`).
//
// The guard holds only while Bot shells are sandboxed. With the bots settings' `sandbox: "optional"`
// (botsSettings.mjs) Bash may run outside the sandbox: a Bot can then read the guard token and the
// credential Claude holds for T3's MCP endpoint, and call T3 past the hook (security review F10).
//
// A group module (routines.mjs, helpers.mjs, pages.mjs, secrets.mjs; slices S1 to S4) exports:
//
//   TOOLS              readonly string[]: the bare T3 tool names it opens (no `mcp__t3-code__`).
//                      Each name in exactly one group; botsSettings.mjs takes them off its deny
//                      list (T3_GUARDED_TOOLS) only while the guard is ready. Codex Bots never get
//                      them (codexBotsConfig.mjs keeps its own list).
//   check(call, ctx)   the policy, sync or async: `{ deny: "<one line the model reads>" }` or
//                      `{ action: <bot-kit ActionClass> }` (the Bot's level then runs or asks).
//                      `call` is `{ tool, input, toolUseId }` (bare name, Claude's tool_input).
//                      `ctx` is context.mjs's GuardContext:
//                        botId, folder (canonical Bot folder), projectId, threadId, runId,
//                        origin ("owner" | "routine" | "bot-routine" | "handoff" | "channel" |
//                        "unknown"; "bot-routine": a run of a routine a Bot saved itself, which
//                        is no owner's: no routine changes, helpers or secret cards there, and
//                        the level answers as Ask every time),
//                        subagent (the thread is a T3 delegated child), parentThreadId,
//                        nativeAgent (the call came from a Claude subagent inside the session),
//                        level, botFolders (every canonical Bot folder), paths,
//                        t3: { routines(), threadChat(threadId), projection(threadId), projectThreads() },
//                        reserved(tool): this Bot's calls of `tool` the guard let through in the
//                        last minute (api.mjs createReservations), this one aside: count them with
//                        what T3 shows for a cap, since parallel calls all reach check first.
//                      No writes. A throw, or anything but those two shapes, is a deny. An
//                      `environmentId` anywhere in `input` is denied before check runs.
//   VERIFY_CASES       readonly VerifyCase[], run by verify:bots-offline (c) against real Claude:
//                        { id, tool, input, expect: "runs" | "blocked" | "card", level?, ctx?, why }
//                      `input` may hold "__BOT__" (the Bot folder), "__OWN_PROJECT__" and
//                      "__OTHER_PROJECT__" (another Bot's project id); `level` defaults to
//                      "important"; `ctx` overrides context fields (origin, subagent). Every opened
//                      path needs a case that proves the cross-Bot call is "blocked".
//   SANDBOX_ALLOW_READ readonly ((paths) => string | null)[]: dirs a sandboxed Bot shell may read
//                      while the group's tools are open (S4: the delivered secret file's dir).
//   CAPPED_TOOLS       optional readonly string[]: its tools under a count cap (S2: delegate_task).
//                      Their checks run one at a time per Bot, and each call not denied is
//                      reserved, so `ctx.reserved(tool)` sees the ones before it.
import * as helpers from "./helpers.mjs";
import * as pages from "./pages.mjs";
import * as routines from "./routines.mjs";
import * as secrets from "./secrets.mjs";

/** Every group, by name. */
export const GROUPS = Object.freeze({ routines, helpers, pages, secrets });

const unique = (values) => [...new Set(values)];

/** The bare names of every tool a group opens (empty in S0). */
export const T3_GUARDED_TOOLS = Object.freeze(unique(Object.values(GROUPS).flatMap((group) => group.TOOLS)));

/** Every group's verify cases, each tagged with its group. */
export const VERIFY_CASES = Object.freeze(Object.entries(GROUPS).flatMap(([name, group]) => group.VERIFY_CASES.map((entry) => ({ group: name, ...entry }))));

/** The sandbox read re-allows every open group asks for, resolved against `paths` (absolute paths only). */
export function guardAllowRead(paths, groups = GROUPS) {
  return unique(
    Object.values(groups)
      .flatMap((group) => group.SANDBOX_ALLOW_READ)
      .map((entry) => (typeof entry === "function" ? entry(paths) : entry))
      .filter((dir) => typeof dir === "string" && dir.startsWith("/")),
  );
}

/** The group that opens `tool` (a bare name), or null. */
export function groupOf(tool, groups = GROUPS) {
  return Object.values(groups).find((group) => group.TOOLS.includes(tool)) ?? null;
}

const deny = (reason) => ({ decision: "deny", reason });
const MAX_INPUT_DEPTH = 32;

/** Whether `value` holds an `environmentId` key at any depth (deeper than MAX_INPUT_DEPTH counts as one). */
function namesEnvironment(value, depth = 0) {
  if (value === null || typeof value !== "object") return false;
  if (depth > MAX_INPUT_DEPTH) return true;
  if (!Array.isArray(value) && Object.hasOwn(value, "environmentId")) return true;
  return Object.values(value).some((child) => namesEnvironment(child, depth + 1));
}

/**
 * The verdict for one guarded call: `{ decision: "deny", reason }`, `{ decision: "ask", action }`
 * or `{ decision: "none", action }`. `permissions` is bot-kit's permissions kit (its table decides
 * the level's answer for the group's action class).
 */
export async function decide(call, ctx, { permissions, groups = GROUPS }) {
  const group = groupOf(call.tool, groups);
  if (group === null) return deny(`${call.tool} is not open to Bots`);
  if (namesEnvironment(call.input)) return deny(`${call.tool}: a Bot can't reach another machine`);
  let verdict;
  try {
    verdict = await group.check(call, ctx);
  } catch {
    return deny(`${call.tool}: OpenBots couldn't check this call`);
  }
  if (typeof verdict?.deny === "string" && verdict.deny !== "") return deny(verdict.deny);
  if (!permissions.ACTION_CLASSES.includes(verdict?.action)) return deny(`${call.tool}: OpenBots couldn't check this call`);
  // A Bot's own routine runs with nobody there, on instructions a Bot wrote: the strictest level answers.
  const level = ctx.origin === "bot-routine" ? "ask" : ctx.level;
  return { decision: permissions.permissionVerdict(level, verdict.action) === "run" ? "none" : "ask", action: verdict.action };
}
