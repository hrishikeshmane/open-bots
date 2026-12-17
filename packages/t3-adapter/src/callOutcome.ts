/**
 * Whether a failed tool call never started. Claude Code says so two ways (measured with Claude Code
 * 2.1.351 against a stub model, its stream-json):
 *   - a code T3 keeps on the item (`toolNonExecutionKind`, from Claude's `non_execution_kind`):
 *     "permission-rule" for a deny rule or a hook that blocked it (the launcher's guard),
 *     "user-rejected" for a no; "cancelled" and "interrupted" are a Stop (the item says so itself);
 *   - only words for a tool the session doesn't offer (a locked-down Bot, a disallowed tool): Claude
 *     marks it `call_ended: "target_unavailable"`, which T3 does not keep, and its result reads
 *     "Error: No such tool available: Bash. …" (the model is told the same inside
 *     `<tool_use_error>`). Older Claude Codes said a deny rule and a hook only in words too
 *     ("Permission to use Bash with command touch x has been denied.", "PreToolUse:Bash hook error: …").
 * A command that ran and failed comes back as "Exit code 3" and its output (or its output alone), so
 * anything else is a call that ran. The words are in the item's output, which the wire leaves out
 * (`outputOmitted`): only a full item (`thread.getItem`) has them; the code is on every item.
 */
const NEVER_RAN = [/^No such tool available\b/, /^Permission to use \S.* has been denied\b/, /^PreToolUse:\S+ hook error:/];
/** What Claude Code puts before its words: the model's `<tool_use_error>` tag, the result's "Error: ". */
const LEAD = /^\s*(?:<tool_use_error>)?\s*(?:Error:\s*)?/;

/** `toolNonExecutionKind` values that say a call never started (a Stop's two are the item's own status). */
export function kindSaysNeverRan(kind: string | null | undefined): boolean {
  return typeof kind === "string" && kind !== "" && kind !== "cancelled" && kind !== "interrupted";
}

export function resultSaysNeverRan(text: string): boolean {
  // Claude wraps only a call it refused in `<tool_use_error>` (one that ran comes back as "Exit code N").
  if (/^\s*<tool_use_error>/.test(text)) return true;
  const said = text.replace(LEAD, "");
  return NEVER_RAN.some((pattern) => pattern.test(said));
}

/** The text of a tool call's output as T3 keeps it: a string, text blocks, or an MCP result's content. */
export function toolOutputText(output: unknown): string {
  if (typeof output === "string") return output;
  const blocks = Array.isArray(output) ? output : output !== null && typeof output === "object" && Array.isArray((output as { content?: unknown }).content) ? (output as { content: Array<unknown> }).content : [];
  return blocks
    .map((block) => (block !== null && typeof block === "object" && (block as { type?: unknown }).type === "text" && typeof (block as { text?: unknown }).text === "string" ? (block as { text: string }).text : ""))
    .join("\n");
}
