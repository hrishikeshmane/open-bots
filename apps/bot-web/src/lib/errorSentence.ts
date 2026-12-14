/**
 * What a person reads when something fails (v0.7 §0 "every error as one plain sentence"): never a
 * stack, a class name, JSON or a schema path. A plan's refusal says its first problem; a network
 * failure says the computer can't be reached; anything else technical says the fallback.
 */
import { isPlanError } from "@open-bots/bot-kit/bots";

/** Signs of plumbing a person shouldn't read: a stack frame, an object, a code, an exception's name. */
const TECHNICAL = /(\bat\s+\S+\s+\(|[{}[\]<>]|\b[A-Z][a-zA-Z]*(Error|Exception)\b|\bE[A-Z]{3,}\b|\bundefined\b|\bnull\b|\bNaN\b|=>|::|\bstatus \d{3}\b|^\d{3}\b)/;
const NETWORK = /failed to fetch|networkerror|network request failed|load failed|econnrefused|fetch failed/i;
/** The longest sentence shown; a longer one is a dump, not a sentence. */
const MAX = 160;

function sentence(text: string): string {
  const trimmed = text.trim().replace(/\s+/g, " ");
  const first = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  return /[.!?…]$/.test(first) ? first : `${first}.`;
}

/** One plain sentence for `cause`, or `fallback` when it has none a person could use. */
export function errorSentence(cause: unknown, fallback = "Something went wrong. Try again."): string {
  if (isPlanError(cause)) {
    if (cause.detail) return errorSentence(cause.detail, fallback);
    const issue = cause.issues[0];
    return issue === undefined ? "The Bot can't be saved." : errorSentence(`The Bot can't be saved: ${issue.message}`, "The Bot can't be saved.");
  }
  const raw = cause instanceof Error ? cause.message : typeof cause === "string" ? cause : "";
  // The first line, without "Error:" style prefixes.
  const line = (raw.split(/\r?\n/, 1)[0] ?? "").replace(/^(?:[A-Za-z]*Error|Uncaught|Exception):\s*/, "").trim();
  if (line === "") return fallback;
  if (NETWORK.test(line)) return "Couldn't reach your computer. Check that OpenBots is running, then try again.";
  if (line.length > MAX || TECHNICAL.test(line)) return fallback;
  return sentence(line);
}

/**
 * `what` failed, then one plain sentence for `cause` (or "Try again."): for a catch around work that
 * should not throw, whose own words ("Cannot read properties of undefined") a person can't use.
 */
export function failedSentence(what: string, cause: unknown): string {
  return `${what}. ${errorSentence(cause, "Try again.")}`;
}
