/**
 * Scripted behaviour of the fake agent, kept pure so it is unit-testable.
 *
 * The first word of the user's prompt picks a scenario:
 *   /script <name> [text]  run a step script (scripts/<name>.json); {{input}} = text
 *   /script {…json…}       run an inline step script
 *   /script                list the available scripts
 *   /approve <text>  ask for a (fake) tool permission, then report the decision
 *   /slow <text>     stream slowly (about 10s) so Stop and steering can be tested
 *   /think <text>    emit a reasoning chunk before the reply
 *   /fail [cause]    fail the turn with an error, as a real provider words that cause
 *                    (auth, model, usage, network, overloaded; plain without one: select.ts FAILURES)
 *   /recall          reply with this conversation's earlier messages (what a resumed session carries over)
 *   /persona         reply with the instruction files this session loaded when it started
 *                    (CLAUDE.md and its @imports, or AGENTS.md: instructions.ts)
 *   anything else    stream an echo reply word by word (or run
 *                    OPEN_BOTS_FAKE_DEFAULT_SCRIPT when that is set)
 */
export type FakeScenario =
  | { readonly kind: "echo"; readonly text: string }
  | { readonly kind: "approve"; readonly text: string }
  | { readonly kind: "slow"; readonly text: string }
  | { readonly kind: "think"; readonly text: string }
  | { readonly kind: "fail"; readonly cause: FailCause }
  | { readonly kind: "persona" }
  | { readonly kind: "recall" }
  | { readonly kind: "script"; readonly name: string; readonly input: string }
  | { readonly kind: "inline"; readonly json: string }
  | { readonly kind: "list" };

/** What `/fail <cause>` imitates: a sign-in, a model, a usage limit, the network, an overload; plain otherwise. */
export const FAIL_CAUSES = ["plain", "auth", "model", "usage", "network", "overloaded"] as const;
export type FailCause = (typeof FAIL_CAUSES)[number];

export function parseScenario(prompt: string): FakeScenario {
  const trimmed = prompt.trim();
  const match = /^\/(approve|slow|think|fail|script|persona|recall)\b\s*/i.exec(trimmed);
  if (match === null) return { kind: "echo", text: trimmed };
  const rest = trimmed.slice(match[0].length);
  const kind = match[1]!.toLowerCase();
  switch (kind) {
    case "approve":
      return { kind: "approve", text: rest };
    case "slow":
      return { kind: "slow", text: rest };
    case "think":
      return { kind: "think", text: rest };
    case "persona":
      return { kind: "persona" };
    case "recall":
      return { kind: "recall" };
    case "script": {
      if (rest.startsWith("{")) return { kind: "inline", json: rest };
      const [name = "", ...input] = rest.split(/\s+/);
      if (name === "" || name.toLowerCase() === "list") return { kind: "list" };
      return { kind: "script", name, input: input.join(" ") };
    }
    default: {
      const cause = rest.split(/\s+/, 1)[0]!.toLowerCase();
      return { kind: "fail", cause: FAIL_CAUSES.find((known) => known === cause) ?? "plain" };
    }
  }
}

/** T3's line before the latest user message when it prepends history. */
const USER_MESSAGE_MARKER = /(?:^|\n)User message:[ \t]*\r?\n/g;

/**
 * The latest user message, after the last `User message:` line. A fresh ACP
 * session (the agent was reaped after ~30 min idle, the session was detached,
 * Stop restarted the runtime) gets the thread's history in the prompt itself:
 * `${context}\n\nUser message:\n${userText}`, where context is "Context handoff
 * (…)" sections of "[Historical …]" items (T3's ProviderTurnStartService and
 * ContextHandoffService). The history is context only; the command is what follows.
 */
export function latestUserMessage(prompt: string): string {
  let after = -1;
  for (const match of prompt.matchAll(USER_MESSAGE_MARKER)) after = match.index + match[0].length;
  return after === -1 ? prompt : prompt.slice(after);
}

/**
 * T3 wraps the user's text in its own instructions before handing the prompt
 * to a provider (`<t3_code_instructions>…<user_request>TEXT</user_request>…`)
 * and may prepend the thread's history (`latestUserMessage`). Returns just the
 * latest user text.
 */
export function extractUserRequest(prompt: string): string {
  const latest = latestUserMessage(prompt);
  const start = latest.indexOf("<user_request>");
  const body = start === -1 ? latest : latest.slice(start + "<user_request>".length);
  // T3 appends its own sections after the request (and skips the wrapper for
  // prompts that start with "/"), so cut at whichever marker comes first.
  const ends = ["</user_request>", "<runtime_info>", "<pull_request_linking>", "<t3_code_"]
    .map((marker) => body.indexOf(marker))
    .filter((index) => index !== -1);
  return channelOwnerText(withoutSenderNote(body.slice(0, ends.length > 0 ? Math.min(...ends) : body.length).trim()));
}

/**
 * The line the server puts before a message nobody typed in the chat ("[T3 Code: scheduled task
 * … sent this prompt, not the user typing in this chat.]", contracts `withMessageSenderNote`):
 * context for the model, which a Bot never repeats (bot-kit persona). The echo leaves it out, as a
 * Bot following its rules does.
 */
const SENDER_NOTE = /^\[T3 Code: [^\]\n]*\][^\S\n]*(?:\r?\n)+/u;

export function withoutSenderNote(text: string): string {
  return text.replace(SENDER_NOTE, "");
}

/**
 * A message from a channel (OpenBots' channels host, bot-kit channels `channelFrame`) is the
 * owner's words inside `<owner-NONCE>` tags of a `<channel-NONCE>` frame: the scenario is picked
 * from the last of them, so "/approve …" or "/slow …" sent from Slack drives the fake agent as it
 * would typed in the app. Anything else is returned as it is.
 */
export function channelOwnerText(text: string): string {
  const frame = /^<channel-([0-9a-f]{8})\b/u.exec(text.trimStart());
  if (frame === null) return text;
  const nonce = frame[1]!;
  const owners = [...text.matchAll(new RegExp(`<owner-${nonce}>([\\s\\S]*?)</owner-${nonce}>`, "gu"))].map((match) => match[1]!.trim());
  return owners.at(-1) ?? text;
}

export function replyFor(text: string): string {
  const quoted = text.length > 0 ? `"${text}"` : "nothing";
  return `**Fake agent** here (no model was called). You said ${quoted}.`;
}

/** Splits a reply into streaming chunks that keep their whitespace. */
export function chunkReply(reply: string): ReadonlyArray<string> {
  return reply.match(/\S+\s*/g) ?? [reply];
}
