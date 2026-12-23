/**
 * Approval policy for the chat, in ONE place (`@open-bots/t3-adapter/policy`): the adapter's
 * command gate and bot-kit's cards both call these, so what the UI offers and what the adapter
 * lets through cannot drift. Pure: our plain types only (bot-kit compiles it with lib ESNext).
 *
 * Rules (PLAN plan-gate decision 3, chat review rounds 1 and 2):
 *   - a connector tool is recognized in every spelling we know (`mcp__connectors__x`,
 *     `connectors.x` / `:x` / `/x`, a bare `<app>_x` with a known app prefix, or
 *     `toolSource.key === "mcp:connectors"`). That only picks the CARD (draft vs approval);
 *   - "Allow this session" (`acceptForSession`) is an ALLOWLIST: only a call linked by its native
 *     id to something known not to be a connector (a T3 command with a real command line, a file
 *     change, a Claude built-in by exact name, T3's own tools) that says concretely what it runs.
 *     Everything else, any MCP or dynamic tool included, is Allow once / Deny (fail closed). A
 *     Claude Bot's: an edit only, kept by the launcher and never sent (CLAUDE_SESSION_WIDE);
 *   - `acceptAlways` is never sent;
 *   - an ACP form elicitation (`<session>:elicitation:<n>`, codex-acp's MCP tool approvals among
 *     them) is never answered in a way that remembers a permission: the gate checks every one,
 *     recognized or not, and a form that cannot be answered one-time can only be denied.
 */
import { BOTS_PROVIDER_INSTANCE_ID } from "./botsInstance.ts";
import type { ChatAnswers, ChatItem, ChatPendingQuestion, ChatQuestion, ThreadChatView, ThreadPendingPreview } from "./types.ts";

/** The MCP server key connectors-mcp registers (`.mcp.json`). */
export const CONNECTORS_SERVER = "connectors";
/** `toolSource.key` T3 puts on tools of an MCP server (`mcp:<server>`). */
export const CONNECTORS_SOURCE_KEY = `mcp:${CONNECTORS_SERVER}`;

/**
 * App prefixes (snake_case, as connectors-mcp names tools `<snake(app)>_<tool>`) that mark a bare
 * tool name as a connector tool. Mirrors the app lists in packages/connectors-mcp/src/classify.ts
 * (a test keeps them in step) plus the apps bot-kit has a look for.
 */
export const KNOWN_CONNECTOR_APPS: ReadonlyArray<string> = [
  // connectors-mcp COMMUNICATION_APPS
  "gmail", "google_mail", "outlook", "microsoft_outlook", "slack", "discord", "telegram", "teams",
  "microsoft_teams", "twilio", "sendgrid", "mailgun", "postmark", "resend", "whatsapp", "x",
  "twitter", "linkedin", "mastodon", "bluesky", "intercom", "zendesk", "front", "mailchimp",
  "messagebird", "vonage", "signal", "matrix", "google_chat", "reddit", "threads", "facebook",
  "instagram", "github", "gitlab", "bitbucket",
  // CALENDAR_APPS
  "google_calendar", "calendar", "outlook_calendar", "microsoft_calendar", "cal_com", "calendly", "icloud_calendar", "fastmail_calendar",
  // AUTOMATION_APPS
  "ifttt", "zapier", "make", "n8n", "pipedream", "webhook", "webhooks", "integromat",
  // FINANCIAL_APPS
  "stripe", "paypal", "plaid", "square", "brex", "ramp", "wise", "coinbase", "mercury",
  "quickbooks", "xero", "chargebee", "paddle", "lemonsqueezy", "adyen", "braintree", "revolut",
  // apps with a look in bot-kit, and common workspace apps
  "notion", "google_drive", "google_docs", "google_sheets", "drive", "linear", "jira", "confluence", "asana", "trello", "airtable", "hubspot", "salesforce", "dropbox", "box", "figma", "notes",
];

const APPS_BY_LENGTH = [...KNOWN_CONNECTOR_APPS].sort((a, b) => b.length - a.length);

export interface ParsedToolName {
  /** MCP server, when the name carries one. */
  readonly server: string | null;
  readonly tool: string;
}

/** `mcp__<server>__<tool>` (Claude), `<server>.<tool>` (ACP, Codex; also `:` and `/`) or a bare name. */
export function parseToolName(raw: string | null | undefined): ParsedToolName | null {
  if (!raw) return null;
  const claude = /^mcp__(.+?)__(.+)$/.exec(raw);
  if (claude) return { server: claude[1]!, tool: claude[2]! };
  const qualified = /^([^\s.:/]+)[.:/](\S+)$/.exec(raw);
  if (qualified) return { server: qualified[1]!, tool: qualified[2]! };
  return { server: null, tool: raw };
}

export interface ConnectorToolRef {
  /** `<app>_<tool>` without the server. */
  readonly name: string;
  /** The app's snake slug (`gmail`, `google_calendar`), or null for the adapter's own tools. */
  readonly app: string | null;
  /** The tool part after the app prefix (`users_messages_send`). */
  readonly action: string;
}

const SNAKE_TOOL = /^[a-z0-9][a-z0-9_]*$/;

/**
 * The connectors-mcp tool behind a raw tool name, or null when it is not one. A server-qualified
 * name counts when the server is `connectors`; a bare name when T3 says it came from the
 * connectors server or it starts with a known `<app>_` prefix.
 */
export function connectorToolOf(toolName: string | null | undefined, toolSourceKey?: string | null): ConnectorToolRef | null {
  const parsed = parseToolName(toolName);
  if (!parsed) return null;
  const fromSource = toolSourceKey === CONNECTORS_SOURCE_KEY;
  if (parsed.server !== null && parsed.server !== CONNECTORS_SERVER && !fromSource) return null;
  const name = parsed.tool;
  if (parsed.server === null && !fromSource) {
    if (!SNAKE_TOOL.test(name)) return null;
    const known = APPS_BY_LENGTH.find((app) => name.startsWith(`${app}_`) && name.length > app.length + 1);
    if (!known) return null;
    return { name, app: known, action: name.slice(known.length + 1) };
  }
  if (name.startsWith("connectors_")) return { name, app: null, action: name.slice("connectors_".length) };
  const known = APPS_BY_LENGTH.find((app) => name.startsWith(`${app}_`) && name.length > app.length + 1);
  if (known) return { name, app: known, action: name.slice(known.length + 1) };
  const underscore = name.indexOf("_");
  return underscore > 0 ? { name, app: name.slice(0, underscore), action: name.slice(underscore + 1) } : { name, app: name, action: "" };
}

/** True for a connectors-mcp tool in any spelling (see connectorToolOf). */
export function isConnectorTool(toolName: string | null | undefined, toolSourceKey?: string | null): boolean {
  return connectorToolOf(toolName, toolSourceKey) !== null;
}

/** What an approval can be about: a tool call, a command or a file change. */
export type ApprovalTarget = Extract<ChatItem, { readonly kind: "tool" | "command" | "file_change" }>;
type ToolItem = ApprovalTarget;
const isToolItem = (item: ChatItem): item is ToolItem => item.kind === "tool" || item.kind === "command" || item.kind === "file_change";
const LIVE = new Set(["pending", "running", "waiting", "idle"]);

export interface ApprovalToolLink {
  readonly tool: ToolItem;
  /** "native": the provider's own call id matched (trusted); "nearest": a guess (never session-allow). */
  readonly how: "native" | "nearest";
}

/**
 * The tool call an approval is about: same native id (Claude, ACP), else the newest live tool
 * before it in its run (Codex app-server's `mcp-elicitation:<server>` ids do not match).
 */
export function linkApprovalTool(
  approval: { readonly nativeId: string | null; readonly runId: string | null },
  items: ReadonlyArray<ChatItem>,
  approvalItem?: ChatItem | null,
): ApprovalToolLink | null {
  const nativeId = approval.nativeId ?? approvalItem?.nativeId ?? null;
  if (nativeId) {
    const byNative = items.findLast((item) => isToolItem(item) && item.nativeId === nativeId);
    if (byNative && isToolItem(byNative)) return { tool: byNative, how: "native" };
    // A WebFetch or WebSearch (`webCallOf`): the call is known, and it is no tool item; never a guess at a neighbour.
    if (items.some((item) => item.kind === "web_search" && item.nativeId === nativeId)) return null;
  }
  const runId = approval.runId ?? approvalItem?.runId ?? null;
  const index = approvalItem ? items.indexOf(approvalItem) : -1;
  for (let at = (index < 0 ? items.length : index) - 1; at >= 0; at -= 1) {
    const item = items[at]!;
    if (runId !== null && item.runId !== null && item.runId !== runId) continue;
    if (isToolItem(item) && LIVE.has(item.status)) return { tool: item, how: "nearest" };
  }
  return null;
}

/** A web call an approval is about: a page to fetch (with the host the URL parser reads), a search, or one that names neither. */
export type WebCall = { readonly kind: "fetch"; readonly url: string; readonly host: string } | { readonly kind: "search" } | { readonly kind: "web" };

const httpUrl = (text: string | null | undefined): URL | null => {
  if (typeof text !== "string") return null;
  try {
    const url = new URL(text.trim());
    return (url.protocol === "https:" || url.protocol === "http:") && url.hostname !== "" ? url : null;
  } catch {
    return null;
  }
};

/**
 * The web call an approval is about, or null: Claude's WebFetch and WebSearch reach T3 as `command`
 * requests about a `web_search` item (T3's Claude adapter), which is no tool item, so only the
 * provider's call id links them. T3 keeps no tool name for either and reads a search's `query`
 * before a fetch's `url` into the same pattern, so a WebSearch for "https://…" looks exactly like a
 * WebFetch (measured: rules-e2e "search"). Which one it is comes only from `toolName`, the tool
 * Claude's own record names (the launcher reads it: rules check `tool`), never from whether the
 * text parses as a URL. A fetch's host is the URL parser's (`https://a.example@b.example/` is
 * b.example), port included when it isn't the default. Without the tool name it is just "the web".
 */
export function webCallOf(
  approval: { readonly nativeId: string | null; readonly prompt?: string | null },
  items: ReadonlyArray<ChatItem>,
  approvalItem?: ChatItem | null,
  toolName?: string | null,
): WebCall | null {
  const nativeId = approval.nativeId ?? approvalItem?.nativeId ?? null;
  if (!nativeId) return null;
  const item = items.findLast((candidate) => candidate.kind === "web_search" && candidate.nativeId === nativeId);
  if (item === undefined || item.kind !== "web_search") return null;
  if (toolName === "WebSearch") return { kind: "search" };
  if (toolName !== "WebFetch") return { kind: "web" };
  const pattern = item.patterns.find((value) => value.trim() !== "") ?? null;
  const url = pattern !== null ? httpUrl(pattern) : httpUrl(approval.prompt);
  return url === null ? { kind: "web" } : { kind: "fetch", url: url.href, host: url.host };
}

/** The address or the words of the web call an approval is about, whole, or null (T3 cuts its prompt's copy at 400 characters). */
export function webCallText(approval: { readonly nativeId: string | null }, items: ReadonlyArray<ChatItem>, approvalItem?: ChatItem | null): string | null {
  const nativeId = approval.nativeId ?? approvalItem?.nativeId ?? null;
  const item = nativeId === null ? undefined : items.findLast((candidate) => candidate.kind === "web_search" && candidate.nativeId === nativeId);
  return item?.kind === "web_search" ? (item.patterns.find((value) => value.trim() !== "")?.trim() ?? null) : null;
}

/** True when the linked tool is a connector tool (name or source). */
export function linkIsConnector(link: ApprovalToolLink | null): boolean {
  return link !== null && link.tool.kind === "tool" && isConnectorTool(link.tool.toolName, link.tool.toolSource?.key);
}

// ------------------------------------------------------------ what an approval is about

/** T3's fallback label for a command it has no text for ("Ran command"); never shown or trusted as the command. */
const PLACEHOLDER_COMMAND = /^(ran|run|running) (a )?command$|^terminal$|^command$/i;
/** ACP's last-resort approval detail, `Session <id>`: says nothing about the call. */
const PLACEHOLDER_SESSION = /^session \S+$/i;

/** True for T3's placeholders ("Ran command", "Session <id>") and blank text. */
export function isPlaceholderText(text: string | null | undefined): boolean {
  if (typeof text !== "string") return false;
  const trimmed = text.trim();
  return trimmed === "" || PLACEHOLDER_COMMAND.test(trimmed) || PLACEHOLDER_SESSION.test(trimmed);
}

/** The command line, or null when T3 has only its placeholder (a command equal to its title is still real). */
export function realCommand(tool: { readonly command: string }): string | null {
  const command = tool.command.trim();
  return command && !PLACEHOLDER_COMMAND.test(command) ? command : null;
}

/**
 * The files of a change, one to a line. A line break in a file's name is spelled out: written as it
 * is, one file would read as two, and the second line could name a place the change never touches.
 */
export function fileLines(paths: ReadonlyArray<string>): string {
  return paths.map((path) => path.replace(/[\n\r\u000b\u000c\u0085\u2028\u2029]/g, (char) => `⟦U+${char.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}⟧`)).join("\n");
}

/** Input fields that say concretely what a tool call does, in order of preference. */
const DETAIL_FIELDS = ["command", "cmd", "file_path", "notebook_path", "path", "url", "pattern", "query", "text", "body", "message"] as const;

export interface ApprovalDetail {
  readonly text: string;
  /** The text is the shell command itself (mono block). */
  readonly isCommand: boolean;
}

/**
 * What an approval is about, in words the user can judge: the real command line, the file
 * change's paths, a concrete input field, else the provider's prompt (not for connector tools,
 * whose card names the action). Never T3's placeholders. Null when there is nothing concrete.
 */
export function approvalDetail(approval: { readonly prompt: string | null }, link: ApprovalToolLink | null): ApprovalDetail | null {
  const tool = link?.tool ?? null;
  if (tool?.kind === "command") {
    const command = realCommand(tool);
    if (command !== null) return { text: command, isCommand: true };
  }
  if (tool?.kind === "file_change") {
    const paths = fileLines(tool.paths.length > 0 ? tool.paths : [tool.fileName.trim()]);
    if (paths) return { text: paths, isCommand: false };
  }
  if (tool?.kind === "tool" && tool.input.kind === "object") {
    const input = tool.input.value;
    const field = DETAIL_FIELDS.map((key) => input[key]).find((value): value is string => typeof value === "string" && !isPlaceholderText(value));
    if (field !== undefined) return { text: field, isCommand: false };
  }
  if (linkIsConnector(link)) return null;
  return approval.prompt !== null && !isPlaceholderText(approval.prompt) ? { text: approval.prompt.trim(), isCommand: false } : null;
}

// ------------------------------------------------------------ "Allow this session"

/**
 * Claude Code's built-in tools, by exact name: the only bare tool names known not to be a
 * connector (Claude names every MCP tool `mcp__<server>__<tool>`). Kept explicit on purpose.
 */
export const CLAUDE_BUILTIN_TOOLS: ReadonlySet<string> = new Set([
  "Bash", "BashOutput", "KillShell", "Edit", "MultiEdit", "Write", "NotebookEdit", "Read", "Grep", "Glob", "LS", "WebFetch", "WebSearch", "TodoWrite",
]);

/** `toolSource.key` of T3's own MCP server (`mcp:t3-code`). */
const T3_SOURCE = /^mcp:(t3-code|t3_code|t3code)$/i;

/**
 * True only for what is known not to be a connector or any other MCP / dynamic tool: a T3 command
 * with a real command line, a file change, a Claude built-in by exact name, or T3's own tool
 * (`t3Tool`, from T3's resolveT3McpToolId) under its server's name. This is not a connector
 * detector: an unknown name is never on the list.
 */
export function isKnownNonConnector(tool: ApprovalTarget): boolean {
  switch (tool.kind) {
    case "command":
      return realCommand(tool) !== null;
    case "file_change":
      return true;
    case "tool": {
      const source = tool.toolSource?.key ?? null;
      if (source !== null && !T3_SOURCE.test(source)) return false;
      if (source === null && tool.toolName !== null && CLAUDE_BUILTIN_TOOLS.has(tool.toolName)) return true;
      // T3's own tool, qualified by T3's server (a bare `schedule_task` could be anyone's).
      const t3Tool: unknown = tool.t3Tool;
      return typeof t3Tool === "string" && t3Tool !== "" && (source !== null || (typeof tool.toolName === "string" && tool.toolName !== t3Tool));
    }
  }
}

/** Request kinds never allowed for the session (app requests, questions, dynamic tools). */
const ONE_AT_A_TIME_KINDS: ReadonlySet<string> = new Set(["mcp-elicitation", "user_input", "dynamic_tool_call"]);

/**
 * "Allow this session" on any card of a Claude Bot but an edit's. The server answers Claude with
 * whatever Claude suggested for the call, or, when it suggested nothing (`$(…)`, a loop, `cd x && …`),
 * with a rule for the whole tool: one command allowed for the session let every later command run, and
 * a `mkdir` let every later edit in the folder be saved. No card shows which it would be. An edit's
 * is kept by the launcher (editGrant.ts), and never sent to the server either (thread.ts).
 */
export const CLAUDE_SESSION_WIDE = "Allow once only: for this Bot, allowing one call for the session could let others through without asking";

/**
 * Null when "Allow this session" may be offered and sent, else why not. An allowlist (review
 * round 2): the approval is linked by native id to a known non-connector call
 * (isKnownNonConnector) and says concretely what it runs (approvalDetail). Everything else is
 * Allow once / Deny. The card and the adapter's gate both call this.
 */
export function sessionAllowRefusal(input: { readonly instanceId: string; readonly requestKind: string; readonly link: ApprovalToolLink | null; readonly prompt: string | null }): string | null {
  if (input.instanceId === BOTS_PROVIDER_INSTANCE_ID && input.requestKind !== "file-change") return CLAUDE_SESSION_WIDE;
  if (ONE_AT_A_TIME_KINDS.has(input.requestKind)) return "App requests are approved one call at a time";
  if (input.link === null || input.link.how !== "native") return "Only a recognized tool call can be allowed for the session";
  if (!isKnownNonConnector(input.link.tool)) return "Only commands, file edits and built-in tools can be allowed for the session";
  if (approvalDetail({ prompt: input.prompt }, input.link) === null) return "Only an approval that says what it runs can be allowed for the session";
  return null;
}

// ------------------------------------------------------------ permission forms (codex-acp and any ACP elicitation)

/** Option values and field names compare as words: `approve_for_session` reads "approve for session". */
const words = (text: string | null | undefined): string => (text ?? "").replace(/[_\-./:]+/g, " ").trim();

const PERSIST_WORDS = String.raw`session|sessions|always|persist\w*|remember\w*|forever|permanent\w*|future|from now on|don'?t ask|do not ask|never ask|trust\w*`;
/** An answer that would remember a permission ("approve_for_session", "Always", "forever"). */
const PERSISTENT = new RegExp(String.raw`\b(${PERSIST_WORDS})\b`, "i");
/** A field that sets how long a permission lasts ("persist", "Remember", "scope", or a description saying so). */
const PERSIST_FIELD = new RegExp(String.raw`\b(${PERSIST_WORDS}|scope|duration|until|expir\w*|lifetime)\b`, "i");
const ONCE = /\b(once|this time|just this|only this|only now|one time|this call|this request)\b/i;
const AFFIRMATIVE = /^(true|yes|y|approve[ds]?|approval|allow(ed|s)?|accept(ed|s)?|ok|okay|confirm(ed)?|run|proceed|grant(ed)?|continue)\b/i;
const NEGATIVE = /^(false|no|n|deny|denied|decline[ds]?|reject(ed)?|cancel(l?ed)?|stop|block(ed)?|abort|refuse[ds]?)\b/i;
const APPROVAL_FIELD = /^(approve[ds]?|approval|allow(ed)?|accept(ed)?|confirm(ed)?|decision|permission|consent|grant(ed)?|authori[sz]e[ds]?)$/i;
/** ACP form elicitations: T3 ids them `<session>:elicitation:<n>`. */
const ELICITATION = /elicitation/i;

const isBoolean = (question: ChatQuestion) => {
  const values = question.options.map((option) => option.value.toLowerCase());
  return values.length === 2 && values.includes("true") && values.includes("false");
};
const persistsByName = (question: ChatQuestion) => PERSIST_FIELD.test(words(question.id)) || PERSIST_FIELD.test(words(question.header));
const persistsByText = (question: ChatQuestion) => PERSIST_FIELD.test(words(question.question));
const approvesByName = (question: ChatQuestion) => APPROVAL_FIELD.test(words(question.id)) || APPROVAL_FIELD.test(words(question.header));

/** An answer's value, label and description, as words. */
function answerTexts(question: ChatQuestion, value: string): ReadonlyArray<string> {
  const option = question.options.find((candidate) => candidate.value === value);
  return [value, option?.label, option?.description].map(words).filter((text) => text !== "");
}
const textsPersist = (texts: ReadonlyArray<string>) => texts.some((text) => PERSISTENT.test(text));
const textsOnce = (texts: ReadonlyArray<string>) => texts.some((text) => ONCE.test(text));
const textsYes = (texts: ReadonlyArray<string>) => texts.some((text) => AFFIRMATIVE.test(text));
const textsNo = (texts: ReadonlyArray<string>) => texts.some((text) => NEGATIVE.test(text));

/** Options that are all yes / no / once / always: an approval switch's, not a real question's. */
const optionsApprove = (question: ChatQuestion) =>
  question.options.length > 0 &&
  question.options.every((option) => {
    const texts = answerTexts(question, option.value);
    return textsYes(texts) || textsNo(texts) || textsOnce(texts) || textsPersist(texts);
  });

/** A field of an approval form: an allow switch, a remember choice, or options that are all yes / no / once / always. */
const isApprovalLike = (question: ChatQuestion) => approvesByName(question) || persistsByName(question) || optionsApprove(question);

/** The value that allows just this once, or null when the field has none. */
function onceAllowValue(question: ChatQuestion): string | null {
  const byName = persistsByName(question);
  const byText = persistsByText(question);
  if (isBoolean(question)) {
    if (byName) return "false"; // "Remember?" no.
    return byText ? null : "true"; // "Allow and remember…": true would remember.
  }
  const safe = question.options.filter((option) => !textsPersist(answerTexts(question, option.value)));
  const once = safe.find((option) => {
    const texts = answerTexts(question, option.value);
    return textsOnce(texts) && !textsNo(texts);
  });
  if (once) return once.value;
  if (byName) return safe.find((option) => textsNo(answerTexts(question, option.value)))?.value ?? null;
  if (byText) return null;
  return safe.find((option) => textsYes(answerTexts(question, option.value)))?.value ?? null;
}

/** The value that denies without remembering anything, or null when the field has none. */
function onceDenyValue(question: ChatQuestion): string | null {
  if (isBoolean(question)) return "false";
  const safe = question.options.filter((option) => !textsPersist(answerTexts(question, option.value)));
  const no = safe.find((option) => textsNo(answerTexts(question, option.value)));
  if (no) return no.value;
  return persistsByName(question) ? (safe.find((option) => textsOnce(answerTexts(question, option.value)))?.value ?? null) : null;
}

const answerValues = (answer: ChatAnswers[string] | undefined): ReadonlyArray<string> => (typeof answer === "string" ? [answer] : Array.isArray(answer) ? answer : []);

/**
 * True when answers could remember a permission: any answer (value, label or description) that
 * says session / always / remember…, anything but a one-time or "no" answer to a field that sets
 * how long a permission lasts, or an answer to a field the form does not have.
 */
export function answersPersistPermission(questions: ReadonlyArray<ChatQuestion>, answers: ChatAnswers): boolean {
  if (Object.keys(answers).some((id) => !questions.some((question) => question.id === id))) return true;
  return questions.some((question) => {
    const remembers = persistsByName(question) || persistsByText(question);
    return answerValues(answers[question.id]).some((value) => {
      const texts = answerTexts(question, value);
      if (textsPersist(texts)) return true;
      if (!remembers) return false;
      if (isBoolean(question)) return value.trim().toLowerCase() !== "false";
      return !(textsOnce(texts) || textsNo(texts));
    });
  });
}

/** An option that would remember a permission ("Always allow", "Remember my choice", "For this session"); a bare "always" is not one ("Always Lisbon"). */
const PERSIST_OPTION =
  /\b((always|forever) (allow|approve|accept|trust|run|grant)\w*|(allow|approve|accept|trust|grant)\w* (always|forever|for (this |the )?sessions?)|remember\w*|(for |this |the )sessions?|don'?t ask|do not ask|never ask|from now on|permanent\w*|persist\w*)\b/i;
const optionsPersist = (question: ChatQuestion) => question.options.some((option) => answerTexts(question, option.value).some((text) => PERSIST_OPTION.test(text)));

/**
 * True for a question the gate treats as a permission request: every ACP form elicitation,
 * recognized or not, and any question with real evidence of one: an option that would remember
 * ("Always allow", "For this session"), or an approval or remember field whose options are all
 * yes / no / once / always. A header or question that merely contains "always" or "allow" is not
 * evidence: T3 ids a Claude AskUserQuestion field by its question text ("Who always gets a fast reply?").
 */
export function isPermissionRequest(question: Pick<ChatPendingQuestion, "nativeId" | "questions">): boolean {
  if (question.nativeId !== null && ELICITATION.test(question.nativeId)) return true;
  return question.questions.some((field) => optionsPersist(field) || ((persistsByName(field) || approvesByName(field)) && optionsApprove(field)));
}

export interface McpApprovalQuestion {
  /** The connector or other MCP tool it is about, when one is live in the run. */
  readonly link: ApprovalToolLink | null;
  readonly connector: boolean;
  /** Answers that allow this one call, or null when the form cannot be answered one-time (Deny only). */
  readonly allow: ChatAnswers | null;
  /** Answers that deny without remembering, or null when the form has none (Deny then stops the run). */
  readonly deny: ChatAnswers | null;
  /** The provider's message ("Allow the notes server to run notes_create?"). */
  readonly prompt: string | null;
}

/**
 * Recognizes an ACP form elicitation that is an MCP tool approval (codex-acp; T3 turns it into a
 * `user_input_request` with id `<session>:elicitation:<n>` and the schema's fields as questions,
 * possibly none). It is one when its fields are all approval or remember switches, or there are
 * none. `allow` and `deny` never remember anything; when a field has no one-time answer, `allow`
 * is null and the card can only deny. The live MCP tool in its run, if any, is what it is about.
 */
export function mcpApprovalQuestion(
  question: Pick<ChatPendingQuestion, "nativeId" | "runId" | "questions">,
  items: ReadonlyArray<ChatItem>,
): McpApprovalQuestion | null {
  if (!question.nativeId || !ELICITATION.test(question.nativeId)) return null;
  const fields = question.questions;
  if (!fields.every(isApprovalLike)) return null;
  // The MCP call waiting on it, when it is already in the feed (it may not be yet).
  const found = linkApprovalTool({ nativeId: null, runId: question.runId }, items);
  const link = found !== null && found.tool.kind === "tool" ? found : null;
  let allow: Record<string, string> | null = {};
  let deny: Record<string, string> | null = {};
  for (const field of fields) {
    const yes = onceAllowValue(field);
    if (yes === null) allow = null;
    else if (allow !== null) allow[field.id] = yes;
    const no = onceDenyValue(field);
    if (no === null) deny = null;
    else if (deny !== null) deny[field.id] = no;
  }
  // A real "no" needs a field that is not only a remember choice.
  if (!fields.some((field) => !persistsByName(field))) deny = null;
  // Belt and braces: what the card sends passes the gate's own check.
  if (allow !== null && answersPersistPermission(fields, allow)) allow = null;
  if (deny !== null && answersPersistPermission(fields, deny)) deny = null;
  return { link, connector: linkIsConnector(link), allow, deny, prompt: fields[0]?.question ?? null };
}

export interface SafePermissionForm {
  /** The fields with every option, free-text entry and default that could remember taken out. */
  readonly questions: ReadonlyArray<ChatQuestion>;
  /** False when a field has nothing safe left to answer with (the card can then only deny). */
  readonly answerable: boolean;
}

/** A permission form that is not an approval card (isPermissionRequest), made safe to show as a question. */
export function safePermissionForm(questions: ReadonlyArray<ChatQuestion>): SafePermissionForm {
  let answerable = true;
  const safe = questions.map((question) => {
    const remembers = persistsByName(question) || persistsByText(question);
    const options = question.options.filter((option) => !answersPersistPermission([question], { [question.id]: option.value }));
    const allowCustomAnswer = question.allowCustomAnswer && !remembers;
    const initialAnswer = question.initialAnswer !== null && !answersPersistPermission([question], { [question.id]: question.initialAnswer }) ? question.initialAnswer : null;
    if ((question.options.length > 0 || question.required) && options.length === 0 && !allowCustomAnswer) answerable = false;
    if (options.length === question.options.length && allowCustomAnswer === question.allowCustomAnswer && initialAnswer === question.initialAnswer) return question;
    return { ...question, options, allowCustomAnswer, initialAnswer };
  });
  return { questions: safe, answerable };
}

// ------------------------------------------------------------ what a thread waits on

/** Which call an approval asks for, so asks for the same call in one run count together: a tool by name, else its kind. */
const callKey = (tool: ApprovalTarget): string => (tool.kind === "tool" ? `tool:${tool.toolSource?.key ?? ""}:${tool.toolName ?? ""}` : tool.kind);

/**
 * The pending request a thread waits on (the one named, else the first approval, else the first
 * question) with the call it is about, linked the way the chat's card links it: an approval to its
 * tool by native id (else the nearest live one), an MCP approval form to the live MCP call in its
 * run. For one-line summaries (the roster's "Wants to use Notes"), never for answering. Null when
 * nothing is pending.
 */
export function pendingApprovalTarget(chat: Pick<ThreadChatView, "pending" | "items">, requestId?: string | null): ThreadPendingPreview | null {
  const { approvals, questions } = chat.pending;
  const approval = approvals.find((candidate) => candidate.requestId === requestId) ?? (questions.some((candidate) => candidate.requestId === requestId) ? undefined : approvals[0]);
  if (approval) {
    const itemOf = (pending: (typeof approvals)[number]) => chat.items.find((candidate) => candidate.kind === "approval" && candidate.requestId === pending.requestId) ?? null;
    const toolOf = (pending: (typeof approvals)[number]) => linkApprovalTool(pending, chat.items, itemOf(pending))?.tool ?? null;
    const tool = toolOf(approval);
    const web = webCallOf(approval, chat.items, itemOf(approval))?.kind ?? null;
    // The same call asked more than once in its run (the chat's batch card: "Send 2 emails?"), each call once.
    const sameRun = approvals.filter((other) => other.runId === approval.runId).map(toolOf);
    const alike = tool === null ? 1 : new Set(sameRun.flatMap((other) => (other !== null && callKey(other) === callKey(tool) ? [other.id] : []))).size;
    return { requestId: approval.requestId, requestKind: approval.requestKind, appName: approval.appName, tool, web, alike, runId: approval.runId };
  }
  const question = questions.find((candidate) => candidate.requestId === requestId) ?? questions[0];
  if (!question) return null;
  const mcp = mcpApprovalQuestion(question, chat.items);
  if (mcp) return { requestId: question.requestId, requestKind: "mcp-elicitation", appName: null, tool: mcp.link?.tool ?? null };
  return { requestId: question.requestId, requestKind: "user_input", appName: null, tool: null, questions: question.questions, runId: question.runId };
}
