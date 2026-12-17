/**
 * Whether a failed tool call never started (or started and did nothing). Claude Code says so two
 * ways; each case below was measured with Claude Code 2.1.351 against a stub model, its stream-json,
 * and what T3 kept read back from a scratch stack's own database:
 *   - a code T3 keeps on the item (`toolNonExecutionKind`, from Claude's `non_execution_kind`):
 *     "permission-rule" for a deny rule, a hook that blocked it (the launcher's guard) or a read
 *     outside the working folders; "user-rejected" for a no; "cancelled" and "interrupted" are a
 *     Stop (the item says so itself);
 *   - only words, for these (Claude marks each in a field T3 does not keep):
 *       a tool the session doesn't offer (a locked-down Bot): "No such tool available: Bash. …";
 *       an input the tool refused (a Bash call with no `command`): "InputValidationError: […]";
 *       a Read of a file that isn't there: "File does not exist. …";
 *       an Edit of a file not read yet, or whose old text isn't in it: "File has not been read yet.
 *       …", "String to replace not found in file. …" (nothing on disk changed, measured);
 *     and from older Claude Codes, a deny rule and a hook in words too ("Permission to use Bash with
 *     command touch x has been denied.", "PreToolUse:Bash hook error: …").
 * T3 keeps Claude's structured result ("Error: " and the words); the words the model is told wrap
 * some of the same in `<tool_use_error>`, and T3 keeps those when a frame has no structured result.
 * Both are read. The tag alone says nothing: only these words do.
 * A call that ran and failed comes back otherwise: a command as "Exit code 3" and its output, an MCP
 * tool's own failure as its own words ("Error: The calendar answered 500": the tool was called), so
 * anything else is a call that ran. The words are in the item's output, which the wire leaves out
 * (`outputOmitted`): only a full item (`thread.getItem`) has them; the code is on every item.
 */
const NEVER_RAN = [
  /^No such tool available\b/,
  /^InputValidationError\b/,
  /^File does not exist\b/,
  /^File has not been read yet\b/,
  /^String to replace not found in file\b/,
  /^Permission to use \S.* has been denied\b/,
  /^PreToolUse:\S+ hook error:/,
];
/** What Claude Code puts before its words: the model's `<tool_use_error>` tag, the result's "Error: ". */
const LEAD = /^\s*(?:<tool_use_error>)?\s*(?:Error:\s*)?/;

/** `toolNonExecutionKind` values that say a call never started (a Stop's two are the item's own status). */
export function kindSaysNeverRan(kind: string | null | undefined): boolean {
  return typeof kind === "string" && kind !== "" && kind !== "cancelled" && kind !== "interrupted";
}

export function resultSaysNeverRan(text: string): boolean {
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
