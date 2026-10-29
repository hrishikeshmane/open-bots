/**
 * Who stopped a run, in plain words (research 29 WP10, T3 #24299). T3 keeps the stop's reason as
 * the run's interrupt request: "Stopped by user" when a person pressed Stop (clients send no
 * reason), "Stopped by an agent[: why]" for an agent's `t3_thread_interrupt`, and whatever a
 * server caller passed; the result says "Stopped by the provider" when nothing asked. The launcher
 * stops runs with "OpenBots: <why>" (handoffWorker.mjs, roomHost.mjs, freshDelivery.mjs): the
 * owner's own stops ("the owner stopped the handoff", "…paused handoffs", "you stopped the room")
 * read as yours.
 */
import { stripHiddenChars } from "../bots/hidden.ts";

export type Stopper = "you" | "openbots" | "agent" | "provider" | "other";

export interface StopCause {
  readonly by: Stopper;
  /** Why, in plain words (an agent's or another caller's text: untrusted, one line, capped); null when none. */
  readonly why: string | null;
}

/** The longest "why" shown (characters, with its "…"). */
export const STOP_WHY_MAX = 120;

// "Interrupt requested" and "Run interrupted by user": an older server's words for the same.
const USER_STOP = /^(?:stopped by (?:the )?user|interrupt requested|(?:run )?interrupted by (?:the )?user)\.?$/i;
const AGENT_STOP = /^stopped by an agent(?::\s*([\s\S]*))?$/i;
const PROVIDER_STOP = /^stopped by the provider\.?$/i;
const OPENBOTS_STOP = /^OpenBots:\s*([\s\S]*)$/;
// The launcher's own reasons, in the words a person reads ("reservation" is the launcher's).
// "…s were paused": an older launcher's words for the owner's pause.
const OWNER_STOPS = [/^the owner (?:stopped|paused)\b/i, /^you stopped\b/i, /^\w+s were paused\.?$/i];
const OPENBOTS_WHY: ReadonlyArray<readonly [RegExp, string]> = [
  [/^no answer in time\.?$/i, "no answer in time"],
  [/couldn't get a clean start/i, "it couldn't start cleanly"],
  [/reservation the launcher no longer holds/i, "it wasn't expecting this run"],
  [/instructions or memory changed/i, "its instructions or memory changed"],
  [/^it was shutting down\.?$/i, "it was shutting down"],
];

function plainLine(text: string): string | null {
  const line = stripHiddenChars(text).replace(/\s+/g, " ").trim().replace(/\.$/, "");
  if (line === "") return null;
  const chars = Array.from(line);
  return chars.length > STOP_WHY_MAX ? `${chars.slice(0, STOP_WHY_MAX - 1).join("").trimEnd()}…` : line;
}

/** Who stopped it, from the run's interrupt request (else its result's) message; null or empty reads as yours. */
export function stopCause(message: string | null | undefined): StopCause {
  const text = typeof message === "string" ? message.trim() : "";
  if (text === "" || USER_STOP.test(text)) return { by: "you", why: null };
  const agent = AGENT_STOP.exec(text);
  if (agent) return { by: "agent", why: agent[1] === undefined ? null : plainLine(agent[1]) };
  if (PROVIDER_STOP.test(text)) return { by: "provider", why: null };
  const ours = OPENBOTS_STOP.exec(text);
  if (ours) {
    const why = ours[1]!.trim();
    if (OWNER_STOPS.some((pattern) => pattern.test(why))) return { by: "you", why: null };
    const known = OPENBOTS_WHY.find(([pattern]) => pattern.test(why));
    return { by: "openbots", why: known ? known[1] : plainLine(why) };
  }
  return { by: "other", why: plainLine(text) };
}

/** The stop's cause from a run's items: its interrupt request's message, else its result's. */
export function runStopCause(runItems: ReadonlyArray<{ readonly kind: string; readonly message?: string }>): StopCause {
  const request = runItems.findLast((item) => item.kind === "interrupt_request");
  const result = runItems.findLast((item) => item.kind === "interrupt_result");
  return stopCause(request?.message ?? result?.message ?? null);
}

const withWhy = (text: string, why: string | null) => (why ? `${text}: ${why}` : text);

/** A stopped run's fold label: "You stopped after 3s", "OpenBots stopped this after 3s: no answer in time"… */
export function stoppedLabel(cause: StopCause, time: string | null): string {
  const after = time ? ` after ${time}` : "";
  switch (cause.by) {
    case "you":
      return time ? `You stopped after ${time}` : "You stopped it";
    case "openbots":
      return withWhy(`OpenBots stopped this${after}`, cause.why);
    case "agent":
      return withWhy(`An agent stopped this${after}`, cause.why);
    case "provider":
      return `The provider stopped this${after}`;
    default:
      return withWhy(`Stopped${after}`, cause.why);
  }
}

/** The stop's centered chip: "Stopped" when you did, else who did. */
export function stoppedChip(cause: StopCause): string {
  switch (cause.by) {
    case "you":
      return "Stopped";
    case "openbots":
      return withWhy("Stopped by OpenBots", cause.why);
    case "agent":
      return withWhy("Stopped by an agent", cause.why);
    case "provider":
      return "Stopped by the provider";
    default:
      return withWhy("Stopped", cause.why);
  }
}
