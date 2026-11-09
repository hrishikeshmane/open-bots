/**
 * How the host orders a channel's inbound messages (docs/hld/channels.md §3.2, §3.5): one
 * delivery in flight per binding, a burst of messages becomes one turn, a busy Bot gets nothing
 * until it is quiet (no steer, no interrupt), and messages that are old when they arrive don't
 * run unasked: older than 30 minutes, they wait for the owner's "go" (one line names the offline
 * window and how many). Queued messages that couldn't go within 6 hours expire with one line.
 * Every line OpenBots itself posts in the channel is here. Pure.
 */

/** A message older than this when the host first sees it waits for "go". */
import { isoOf } from "./time.ts";

export const STALE_AFTER_MS = 30 * 60_000;
/** Messages that couldn't be delivered within this expire (one line says so). */
export const QUEUE_EXPIRY_MS = 6 * 60 * 60_000;
/** After this, a reply still not there gets one "Still working" line. */
export const STILL_WORKING_MS = 2 * 60_000;
/** The host waits this long after the newest message of a burst before it delivers. */
export const BURST_SETTLE_MS = 1_500;

/** The owner's "go" (any case, a final dot or "!" allowed). */
export function isGo(text: string): boolean {
  return /^\s*go[.!]?\s*$/iu.test(text);
}

/** Whether a message written at `atMs` and first seen at `seenMs` is stale. */
export const isStale = (atMs: number, seenMs: number) => Number.isFinite(atMs) && seenMs - atMs > STALE_AFTER_MS;

/** "09:02" in `timeZone` (24 h; UTC on a bad zone). */
export function clockText(ms: number, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(ms);
  } catch {
    return isoOf(ms).slice(11, 16);
  }
}

/** The stale gate's line: "I was offline 09:02–11:40 and missed 3 messages. Reply **go** to have me answer them." */
export function staleNotice(input: { readonly count: number; readonly fromMs: number | null; readonly toMs: number; readonly timeZone: string }): string {
  const what = input.count === 1 ? "a message" : `${input.count} messages`;
  const window = input.fromMs === null ? "I was offline" : `I was offline ${clockText(input.fromMs, input.timeZone)}–${clockText(input.toMs, input.timeZone)}`;
  return `${window} and missed ${what}. Reply **go** to have me answer ${input.count === 1 ? "it" : "them"}.`;
}

/** Every line OpenBots posts in the channel itself (never the Bot's words). */
export const CHANNEL_LINES = Object.freeze({
  continue: (link: string) => `Tap to continue: ${link}`,
  continueNoLink: "Open OpenBots on your computer and press Continue in Settings › Notifications › Channels.",
  stillWorking: "Still working on it.",
  expired: "I couldn't get to these in time; send again.",
  // The daily limit on automatic work is one cap for everything (routines, handoffs, Slack): three ways to meet it.
  capBySlack: (bot: string, surface = "Slack") => `${bot} has hit today's limit on automatic work, which messages from ${surface} count against. Raise it in the app, or this waits until tomorrow.`,
  capByOther: (bot: string, surface = "Slack") => `${bot}'s routines and handoffs used up today's limit on automatic work. Messages from ${surface} wait until you raise it in the app.`,
  paused: (bot: string, surface = "Slack") => `${bot}'s automatic work is paused for today. Messages from ${surface} wait until you resume it in the app.`,
  noModel: (bot: string) => `${bot}'s model isn't available on this computer, so nothing was sent. Change it in the app.`,
  waitingInApp: (bot: string) => `${bot} is waiting for you in the app: answer it in the app.`,
  /** A message (not an answer) while a card waits: it goes once the card is answered. */
  waitingAck: (bot: string) => `Waiting for you in the app: ${bot} asked you something there. This message goes to it once you answer.`,
  botGone: "The Bot this DM talked to is gone; pick another in the app.",
  noBot: "No Bot is chosen for this DM; pick one in the app.",
  /** Once a Bot is picked: what came while none was there (or was for a deleted one) still waits for Review; new messages don't. */
  reviewWaits: (count: number, bot: string) => `${count === 1 ? "Your earlier message waits" : `Your ${count} earlier messages wait`} for you to review in the app (Settings › Notifications › Channels). New messages go to ${bot}.`,
  needsYou: (bot: string) => `${bot} needs you. Open the app to answer.`,
  accessChange: "Change this in the app.",
  failed: "I couldn't finish that. Open the app to see what happened.",
  test: "Test message from OpenBots: this DM is connected.",
  testTelegram: "Test message from OpenBots: this chat is connected.",
  paired: (bot: string) => `Paired. You're talking to ${bot}.`,
  // A file that didn't come in: said once, by name (never dropped without a word; review M2).
  fileTooLarge: (name: string, surface: string, limitMb: number) => `${name} is over ${surface}'s ${limitMb} MB limit${surface === "Telegram" ? " for bots" : ""}, so your Bot didn't get it.`,
  fileFailed: (name: string) => `${name} couldn't be downloaded, so your Bot didn't get it. Try sending it again.`,
});

/**
 * Text that asks for an access change (pair, unpair, grant, allow, approve…) the channel never
 * makes: answered "Change this in the app" by the host, and still delivered as an ordinary
 * message (it changes nothing either way). Kept narrow: a sentence that merely mentions approval
 * isn't one.
 */
export function asksForAccessChange(text: string): boolean {
  return /^\s*\/?(pair|unpair|disconnect|revoke|grant|allow always|always allow|trust)\b/iu.test(text);
}

/** Whether a message reads as an answer to a card ("yes", "approve", "allow", "deny", a request id): the host says "answer it in the app". */
export function looksLikeCardAnswer(text: string, requestIds: ReadonlyArray<string> = []): boolean {
  const trimmed = text.trim().toLowerCase();
  if (requestIds.some((id) => id !== "" && trimmed.includes(id.toLowerCase()))) return true;
  return /^(y|yes|yep|ok|okay|sure|approve[d]?|allow(ed)?( once)?|accept|deny|no|nope|decline|reject|go ahead|do it)[.!]*$/u.test(trimmed);
}

/** The mark on every line OpenBots posts itself (a Bot's reply wearing it is quoted by renderReply, so it can't pass as ours). */
export const OWN_MARK = "OpenBots:";
/** A line OpenBots posts, marked: "**OpenBots:** Now talking to Ben." */
export const markLine = (text: string): string => `**${OWN_MARK}** ${text}`;
/** A line of a Bot's reply that starts like OpenBots' mark (any emphasis, a quote's ">", spaces): it gets quoted. */
export const OWN_MARK_LINE = /^(?=[ \t>*_~`]*OpenBots\s*:)/gimu;

/** Characters that draw nothing (zero-width spaces and joiners, the word joiner, a BOM, soft hyphens, bidi marks). */
const INVISIBLE = /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0]/gu;
/** Cyrillic and Greek letters drawn like the Latin ones in "OpenBots" (NFKC keeps them apart). */
const LOOKALIKES: Readonly<Record<string, string>> = { О: "O", о: "o", Ο: "O", ο: "o", Օ: "O", օ: "o", р: "p", Р: "P", ρ: "p", Ρ: "P", е: "e", Е: "E", Ε: "E", В: "B", Β: "B", ѕ: "s", Ѕ: "S", Т: "T", Τ: "T", Ν: "N", п: "n", ո: "n" };
/** How much of a line is read for the mark (its lead, then "OpenBots:"); any padding past it would show. */
const MARK_HEAD = 512;
/** The mark after folding: a lead of spaces, quotes, "#", "-", "+", "[" or "(", a list number, then "OpenBots:" (a digit zero for an o too). */
const OWN_MARK_PLAIN = /^[\s>#+\-[(]*(?:\d{1,3}[.)][\s>#+\-[(]*)?[o0]penb[o0]ts\s*:/iu;
/**
 * Whether a line of a Bot's reply would read as OpenBots' mark: NFKC (fullwidth "：", "Ｏ"), no
 * invisible characters, look-alike letters folded, emphasis anywhere in it dropped ("**Open**Bots:"),
 * and any lead of spaces, quotes, a heading's "#", a list's "-", "+", "*" or "1.", a link's "[" (sec M2 should 3).
 */
export function wearsOwnMark(line: string): boolean {
  // Only the start of a line can wear the mark: a long line is read no further than that.
  const plain = line
    .slice(0, MARK_HEAD)
    .normalize("NFKC")
    .replace(INVISIBLE, "")
    .replace(/[\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Armenian}]/gu, (letter) => LOOKALIKES[letter] ?? letter)
    .replace(/[*_~`]/gu, "");
  // Linear: the lead's one run can't trade characters with a second (a list number must sit between them;
  // review: two runs backtracked quadratically on a long line of "[ ").
  return OWN_MARK_PLAIN.test(plain);
}

/** A reply with every line that wears OpenBots' mark quoted ("> "), so only OpenBots' own lines do. */
export function quoteOwnMark(text: string): string {
  return text
    .split("\n")
    .map((line) => (wearsOwnMark(line) ? `> ${line}` : line))
    .join("\n");
}
