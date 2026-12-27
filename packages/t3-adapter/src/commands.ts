/**
 * Adapter commands. Every write the app does against T3 is a `T3Command`:
 * our input type in, our result type out, run against the app's atom
 * registry. The client-runtime `AtomCommand` behind it is never exposed.
 */
import "./english.ts";
import { errorI18nMessage, resolveMarkedText, type MarkedText } from "@t3tools/client-runtime/errors";
import { runAtomCommand, squashAtomCommandFailure, type AtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { AtomRegistry } from "effect/reactivity";

import { serverCopy } from "./copy.ts";
import type { CommandResult } from "./types.ts";

export interface T3Command<I, A> {
  readonly label: string;
  readonly run: (registry: AtomRegistry.AtomRegistry, input: I) => Promise<CommandResult<A>>;
}

/**
 * T3's refusal of an answer to a card it closed already (orchestration-v2 Orchestrator.ts: "Runtime
 * request <id> is resolved."): another tab or device answered it first. Its id is an internal one.
 */
const ANSWERED_ALREADY = /^Runtime request \S+ is resolved\.?$/;
const ANSWERED_ALREADY_WORDS = "This was answered already.";

/**
 * The server refused a message because the chat's provider instance is turned off for its project
 * (T3's `ThreadManagementProviderInstanceDisabledError`: the Bots turned off on the server, which
 * `openbots status` names and `openbots setup` undoes). Its own sentence names the instance and the
 * project's id, so it is told by its code, never shown.
 */
export const PROVIDER_OFF_ERROR = "ThreadManagementProviderInstanceDisabledError";
export const PROVIDER_OFF_WORDS = "Your Bots are turned off on the computer they run on. Run openbots setup there to turn them on, then send it again.";

/**
 * The codes of a failure and the causes under it (a tagged error's `_tag`; a cause that came over
 * the wire keeps it as its `name`), outermost first, a few deep.
 */
export function failureCodes(error: unknown): ReadonlyArray<string> {
  const codes: Array<string> = [];
  let at: unknown = error;
  for (let depth = 0; depth < 6 && at !== null && typeof at === "object"; depth += 1) {
    const record = at as { readonly _tag?: unknown; readonly name?: unknown; readonly cause?: unknown };
    for (const code of [record._tag, record.name]) if (typeof code === "string" && code !== "Error" && !codes.includes(code)) codes.push(code);
    at = record.cause;
  }
  return codes;
}

/** A readable message for any failure T3 or the adapter produces, in OpenBots' words (copy.ts). */
export function describeError(error: unknown): string {
  if (failureCodes(error).includes(PROVIDER_OFF_ERROR)) return PROVIDER_OFF_WORDS;
  const raw = rawError(error);
  return ANSWERED_ALREADY.test(raw.trim()) ? ANSWERED_ALREADY_WORDS : serverCopy(raw);
}

/**
 * What a person reads where T3 names the machine it connects to. T3's connection errors put that
 * environment's label in the sentence ("<host> is not connected.", "<host> disconnected.", "<host>
 * did not confirm the message within 60 seconds.": rpc/client.ts, rpc/session.ts,
 * operations/commands.ts), and the label is the computer's own name, often its full DNS name.
 */
const HOST_WORDS = "OpenBots' server";
/**
 * What `describeError` says for T3's "<host> is not connected." (a command tried while the page's
 * connection is down). The app puts the cause it knows in its place (bot-web lib/reach `reachCause`).
 */
export const NOT_CONNECTED_ERROR = `${HOST_WORDS} is not connected.`;

/** T3's marked text with its `host` value as HOST_WORDS; null when no sentence names a host. */
function withoutHost(text: MarkedText): string | null {
  let named = false;
  const sentences = text.map((sentence) => {
    if (typeof sentence === "string") return sentence;
    const values = (sentence as { readonly values?: Readonly<Record<string, unknown>> }).values;
    if (values === undefined || !("host" in values)) return sentence;
    named = true;
    return { ...sentence, values: { ...values, host: HOST_WORDS } } as typeof sentence;
  });
  return named ? resolveMarkedText(sentences) : null;
}

function rawError(error: unknown): string {
  const marked = errorI18nMessage(error);
  const unnamed = marked === undefined ? null : withoutHost(marked);
  if (unnamed !== null) return unnamed;
  if (error && typeof error === "object") {
    const record = error as { detail?: unknown; message?: unknown; _tag?: unknown };
    if (typeof record.detail === "string" && record.detail) return record.detail;
    if (typeof record.message === "string" && record.message) return record.message;
    if (typeof record._tag === "string") return record._tag;
  }
  return String(error);
}

export function failure(cause: unknown): CommandResult<never> {
  return { ok: false, error: describeError(cause), cause };
}

/**
 * Wraps a client-runtime command: `toInput` maps our input to T3's (it may
 * throw to reject the input), `fromResult` maps T3's result to ours.
 */
export function wrapCommand<I, W, A, B>(
  command: AtomCommand<W, A, unknown>,
  toInput: (input: I) => W,
  fromResult: (result: A, input: I) => B,
): T3Command<I, B> {
  return {
    label: command.label,
    run: async (registry, input) => {
      let mapped: W;
      try {
        mapped = toInput(input);
      } catch (error) {
        return failure(error);
      }
      const result = await runAtomCommand(registry, command, mapped);
      if (result._tag === "Success") return { ok: true, value: fromResult(result.value, input) };
      return failure(squashAtomCommandFailure(result));
    },
  };
}

/** The cause of a send the adapter refused before asking T3 (its images: `imagesRefusal`). */
export const SEND_NOT_SENT = "OpenBotsSendNotSent";

/** A failed send whose `cause` says it never reached T3 (`sendFailure` reads "not-sent"). */
export function notSentFailure(cause: unknown): CommandResult<never> {
  return { ok: false, error: describeError(cause), cause: { _tag: SEND_NOT_SENT, cause } };
}

/**
 * Failures of a message send that happen before the message is sent: the adapter's own check
 * (`SEND_NOT_SENT`), storing its images (`PersistChatAttachmentsError`: only that upload raises
 * it, T3 ws.ts:383-420, and it runs before the dispatch), the environment unknown or not
 * connected, its connection failing to set up, a missing scope (checked here first, or refused by
 * T3 before it reads the command), and reading the thread first (servers that don't resolve the
 * send's context themselves).
 */
const NOT_SENT_TAGS: ReadonlySet<string> = new Set([
  SEND_NOT_SENT,
  "PersistChatAttachmentsError",
  "EnvironmentNotRegisteredError",
  "EnvironmentRpcUnavailableError",
  "ConnectionTransientError",
  "ConnectionBlockedError",
  "EnvironmentAuthorizationError",
  "OrchestrationV2GetThreadProjectionError",
]);

/**
 * What a failed `t3.thread.send` (a message dispatch) means for trying again. Only for that
 * command: others can fail after T3 saved them (`queue.resume` and the notification commands do
 * more work after the commit, Orchestrator.ts ~11080; ThreadMessageIntake.ts:14-15), so never
 * reuse it for them.
 *   - "refused": T3 answered and refused the message (`OrchestrationV2DispatchCommandError`: its
 *     intake and planning run before the commit). Sending it another way can't deliver it twice.
 *     (A storage failure during the commit is reported the same way; T3 rolls that write back.)
 *   - "not-sent": it failed before the message was dispatched (`NOT_SENT_TAGS`: storing its
 *     images, connecting, …): nothing to retry differently, say why and keep the text.
 *   - "unknown": the answer was lost (a timeout, a socket that dropped): T3 may have taken it.
 * Null for a success.
 */
export type SendFailure = "refused" | "not-sent" | "unknown";

export function sendFailure(result: CommandResult<unknown>): SendFailure | null {
  if (result.ok) return null;
  const tag = (result.cause as { readonly _tag?: unknown } | null | undefined)?._tag;
  if (tag === "OrchestrationV2DispatchCommandError") return "refused";
  return typeof tag === "string" && NOT_SENT_TAGS.has(tag) ? "not-sent" : "unknown";
}

/**
 * A card's answer the server refused because the card was answered already (two tabs or devices
 * at once: the server keeps the first, once). Read from T3's own refusal, which names the request's
 * state; never from the status of the call.
 */
export function answeredAlready(result: CommandResult<unknown>): boolean {
  return !result.ok && ANSWERED_ALREADY.test(rawError(result.cause).trim());
}

/** Runs any adapter command; a thrown error becomes a failed result. */
export async function runT3Command<I, A>(
  registry: AtomRegistry.AtomRegistry,
  command: T3Command<I, A>,
  input: I,
): Promise<CommandResult<A>> {
  try {
    return await command.run(registry, input);
  } catch (error) {
    return failure(error);
  }
}

export { newId } from "./uuid.ts";
