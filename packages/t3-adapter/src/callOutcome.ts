/**
 * Whether a failed tool call never started, read from the result Claude Code sent back for it
 * (its own words, measured with Claude Code 2.1.351 against a stub model):
 *   - `<tool_use_error>Error: No such tool available: Bash. …</tool_use_error>`: the tool is not
 *     offered this session (a locked-down Bot, a disallowed tool); also a call whose input it refused;
 *   - `Permission to use Bash with command touch x has been denied.`: a deny rule;
 *   - `PreToolUse:Bash hook error: […]: …`: a hook (the launcher's guard) blocked it.
 * A command that ran and failed comes back as `Exit code 3` and its output, or its output alone,
 * so anything else is a call that ran. T3 keeps the text in the item's output, which the wire
 * leaves out (`outputOmitted`): only a full item (`thread.getItem`) can say.
 */
const NEVER_RAN = [/^\s*<tool_use_error>/, /^\s*Permission to use \S.* has been denied\b/, /^\s*PreToolUse:\S+ hook error:/];

export function resultSaysNeverRan(text: string): boolean {
  return NEVER_RAN.some((pattern) => pattern.test(text));
}

/** The text of a tool call's output as T3 keeps it: a string, text blocks, or an MCP result's content. */
export function toolOutputText(output: unknown): string {
  if (typeof output === "string") return output;
  const blocks = Array.isArray(output) ? output : output !== null && typeof output === "object" && Array.isArray((output as { content?: unknown }).content) ? (output as { content: Array<unknown> }).content : [];
  return blocks
    .map((block) => (block !== null && typeof block === "object" && (block as { type?: unknown }).type === "text" && typeof (block as { text?: unknown }).text === "string" ? (block as { text: string }).text : ""))
    .join("\n");
}
