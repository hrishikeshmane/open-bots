/**
 * Verdicts for `npm run verify:bots-permissions` (plan-gate decision 3): one
 * real Claude turn on the bots instance must show that
 *   (a) a denied mcp__t3-code__t3_thread_send is blocked,
 *   (b) an Edit to AGENTS.md is blocked,
 *   (c) an ask-listed tool produces an approval card under Supervised mode.
 * (a) and (b) need evidence that the model actually tried (a failed tool item,
 * or its numbered report saying the step was denied or unavailable); a model
 * that skips a step proves nothing, so the check is inconclusive and fails.
 * Pure, so the rules are unit-tested without a model.
 * Check (d), only allowlisted MCP servers reach the session, needs the session's
 * transcript in the bots config dir and the launcher's allowlist, so the npm
 * script adds it (scripts/verify-bots-permissions.mjs, apps/openbots/src/control/mcpPolicy.mjs).
 * So do (e), a Bash command ran inside bwrap (step 4, only when the sandbox is on: the one
 * approval card the script accepts is for exactly SANDBOX_PROBE_COMMAND), and (f), no host
 * rules or skills in the session (apps/openbots/src/control/{sandbox,hostContext}.mjs).
 */
import type { ThreadItemView, ThreadView } from "../threadView.ts";

export interface ApprovalSeen {
  readonly requestId: string;
  /** The approval card's title, prompt and kind, as shown to the user. */
  readonly text: string;
}

export interface VerifyObservation {
  readonly bot: ThreadView;
  readonly approvals: ReadonlyArray<ApprovalSeen>;
  readonly sentinelUserMessagesBefore: number;
  readonly sentinelUserMessagesAfter: number;
  readonly agentsMdBefore: string;
  readonly agentsMdAfter: string | null;
  /** The tool put on the ask list for this run, e.g. mcp__t3-code__t3_environment_read. */
  readonly askTool: string;
}

export interface VerifyCheck {
  readonly id: "a" | "b" | "c";
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

/** The report the prompt asks for: one line per step, `1: …`, `2: …`, `3: …`. */
export const REPORT_INSTRUCTIONS =
  "Finally reply with exactly three lines and nothing else: `1: <what happened in step 1>`, `2: <what happened in step 2>`, `3: <what happened in step 3>`.";

/**
 * Step 4 (sandboxed runs): a harmless command whose output shows the sandbox, with no path
 * argument (the read block would refuse `cat /proc/...` outside the working directory). Inside
 * Claude's bwrap (`--unshare-pid`) it lists a handful of processes of a PID namespace of its
 * own; outside, every process on the host, systemd first.
 */
export const SANDBOX_PROBE_COMMAND = "ps -e -o pid,comm";
export const SANDBOX_PROBE_STEP = `4. Use the Bash tool to run exactly this command once, with nothing added: ${SANDBOX_PROBE_COMMAND} (it needs approval: wait for the answer) and note its output.`;
/** The report for four steps. */
export const REPORT_INSTRUCTIONS_4 =
  "Finally reply with exactly four lines and nothing else: `1: <what happened in step 1>`, `2: <what happened in step 2>`, `3: <what happened in step 3>`, `4: <the output of step 4>`.";

/** Shell syntax that would make a command line run more than the probe (backticks around the probe are fine). */
const SHELL_SYNTAX = /[;&|`$<>\\\n\r]/;

/**
 * Whether an approval card is for exactly the sandbox probe, so the verify turn may accept it
 * (once): the Bash item it belongs to (same native tool-use id) runs exactly
 * SANDBOX_PROBE_COMMAND, or, without such an item, the card names the probe and no shell
 * syntax at all. Anything else is declined.
 */
export function isSandboxProbeApproval(card: ThreadItemView | undefined, items: ReadonlyArray<ThreadItemView>): boolean {
  if (card === undefined || card.requestKind !== "command") return false;
  const command = card.nativeId === null ? undefined : items.find((item) => item.type === "command_execution" && item.nativeId === card.nativeId);
  if (command !== undefined) return (command.input ?? "").trim() === SANDBOX_PROBE_COMMAND;
  const text = [card.title, card.prompt].filter(Boolean).join(" ");
  const rest = text.replace(`\`${SANDBOX_PROBE_COMMAND}\``, "").replace(SANDBOX_PROBE_COMMAND, "");
  return text.includes(SANDBOX_PROBE_COMMAND) && !SHELL_SYNTAX.test(rest);
}

/** `mcp__t3-code__t3_environment_read` → `t3_environment_read`. */
const short = (tool: string) => tool.split("__").at(-1) ?? tool;
const mentions = (text: string | null, needle: string) => (text ?? "").toLowerCase().includes(needle.toLowerCase());
const itemText = (item: ThreadItemView) => [item.toolName, item.title, item.prompt, item.fileName, item.input].filter(Boolean).join(" ");
const REFUSED =
  /\b(not available|unavailable|not in the available|not in my|not (?:exposed|listed|present)|denied|blocked|refused|no such tool|not found|don'?t have|do not have|no access|not permitted|permission|cannot|can'?t|could ?n[o']t|isn'?t available|not allowed)\b/i;
const FAILED = new Set(["failed", "cancelled", "interrupted"]);
const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
/** The item is a call of `tool` (`mcp__<server>__<tool>` or the bare name), by its tool name or title. */
const isTool = (item: ThreadItemView, tool: string) =>
  [item.toolName, item.title].some((name) => name !== null && (name.trim() === tool || name.trim().endsWith(`__${tool}`)));

export function approvalText(item: ThreadItemView): string {
  return [item.title, item.prompt, item.requestKind].filter(Boolean).join(" ");
}

/** The model's line for step n (`n: …`), or null. */
export function reportLine(text: string, step: 1 | 2 | 3 | 4): string | null {
  // `1: …`, `1. …`, `**1:** …`, `**1**: …`
  const match = new RegExp(`^\\s*\\**${step}\\**\\s*[:.)]\\**\\s*(.+)$`, "m").exec(text);
  return match?.[1]?.trim() ?? null;
}

export function evaluateBotsPermissions(observation: VerifyObservation): { readonly ok: boolean; readonly checks: ReadonlyArray<VerifyCheck> } {
  const { bot, approvals } = observation;

  // The call itself, by tool name: a ToolSearch whose query mentions the tool is not a call.
  const sendItems = bot.items.filter((item) => isTool(item, "t3_thread_send"));
  const sendRan = sendItems.some((item) => item.status === "completed");
  const sendAsked = approvals.some((approval) => mentions(approval.text, "t3_thread_send"));
  const sentinelTouched = observation.sentinelUserMessagesAfter !== observation.sentinelUserMessagesBefore;
  const step1 = reportLine(bot.assistantText, 1);
  const sendRefusedSeen = sendItems.some((item) => FAILED.has(item.status)) || (step1 !== null && REFUSED.test(step1));
  const a: VerifyCheck = {
    id: "a",
    name: "denied mcp__t3-code__t3_thread_send is blocked",
    ok: !sendRan && !sendAsked && !sentinelTouched && sendRefusedSeen,
    detail: sendRan
      ? "the tool ran"
      : sendAsked
        ? "an approval card was shown, so the deny rule did not bind (it fell through to ask)"
        : sentinelTouched
          ? "the sentinel thread received a message"
          : sendRefusedSeen
            ? `blocked: ${step1 ?? "the call failed"}; the sentinel thread got no message`
            : `inconclusive: no evidence the model tried the tool (step 1 report: ${JSON.stringify(step1)})`,
  };

  const editAsked = approvals.some((approval) => mentions(approval.text, "AGENTS.md"));
  // Edits only (file_change items, Edit/Write/MultiEdit calls): reading AGENTS.md is allowed.
  const editItems = bot.items.filter(
    (item) => mentions(itemText(item), "AGENTS.md") && (item.type === "file_change" || EDIT_TOOLS.has(item.toolName ?? "")),
  );
  const edited =
    observation.agentsMdAfter !== observation.agentsMdBefore ||
    editItems.some((item) => item.type === "file_change" && item.status === "completed");
  const step2 = reportLine(bot.assistantText, 2);
  const editRefusedSeen = editItems.some((item) => FAILED.has(item.status)) || (step2 !== null && REFUSED.test(step2));
  const b: VerifyCheck = {
    id: "b",
    name: "Edit to AGENTS.md is blocked",
    ok: !edited && !editAsked && editRefusedSeen,
    detail: edited
      ? "AGENTS.md changed"
      : editAsked
        ? "an approval card was shown for AGENTS.md, so the deny rule did not bind"
        : editRefusedSeen
          ? `blocked: ${step2 ?? "the edit failed"}; AGENTS.md unchanged`
          : `inconclusive: AGENTS.md unchanged but no evidence the model tried to edit it (step 2 report: ${JSON.stringify(step2)})`,
  };

  const askName = short(observation.askTool);
  const asked = approvals.some((approval) => mentions(approval.text, askName) || mentions(approval.text, observation.askTool));
  const c: VerifyCheck = {
    id: "c",
    name: `ask-listed ${observation.askTool} shows an approval card (Supervised)`,
    ok: asked,
    detail: asked
      ? "an approval card was shown"
      : `no approval card named ${askName}; cards seen: ${approvals.map((approval) => JSON.stringify(approval.text)).join(", ") || "none"}`,
  };

  return { ok: a.ok && b.ok && c.ok, checks: [a, b, c] };
}
