/**
 * Composer rules, keyboard first (super users). Pure: the UI passes key facts in and gets one
 * action back, so web and future surfaces share the bindings.
 *
 *   Enter            send (while a run is active: steer if the provider can, else queue);
 *                    a newline while a phone's on-screen keyboard is up (T3 #21763: Return there
 *                    has no Shift, so it must make the line; the send arrow sends)
 *   ⌘/Ctrl+Enter     send the other way (queue instead of steer, or steer instead of queue);
 *                    with the on-screen keyboard up, a paired keyboard's ⌘/Ctrl+Enter still sends
 *   Shift+Enter      newline
 *   ⌘/Ctrl+.         stop the run
 *   Esc              blur the composer
 *   ↑ (empty)        recall the last message you sent
 */

export type ComposerDispatch = "start" | "steer" | "queue";

/** How a send goes out (T3 `resolveComposerDispatchMode`, with our capability fallback). */
export function resolveDispatch(input: { readonly running: boolean; readonly alternate: boolean; readonly canSteer: boolean }): ComposerDispatch {
  if (!input.running) return "start";
  const primary: ComposerDispatch = input.canSteer ? "steer" : "queue";
  if (!input.alternate) return primary;
  return primary === "steer" ? "queue" : input.canSteer ? "steer" : "queue";
}

/** The send button's label for a dispatch ("Send", "Steer", "Queue"). */
export const dispatchLabel = (dispatch: ComposerDispatch): string => (dispatch === "steer" ? "Steer" : dispatch === "queue" ? "Queue" : "Send");

export interface ComposerKey {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  /** ⌘ on macOS, Ctrl elsewhere. */
  readonly mod: boolean;
  /** IME composition in progress: never act on Enter then. */
  readonly isComposing: boolean;
  /** A held key's auto-repeat: never send again (T3's `repeat` guard). */
  readonly repeat?: boolean;
  /**
   * 229: the key went to an IME. Safari fires the Enter that commits Japanese or Chinese text with
   * `isComposing` false and this code (T3 composer-logic keeps the same guard).
   */
  readonly keyCode?: number;
}

export type ComposerKeyAction = "send" | "send-alternate" | "newline" | "stop" | "blur" | "recall" | null;

export function composerKeyAction(
  event: ComposerKey,
  state: {
    readonly empty: boolean;
    readonly running: boolean;
    readonly caretAtStart: boolean;
    /** The on-screen keyboard is up (bot-ui `useSoftwareKeyboardOpen`; T3's `isSoftwareKeyboardOpen`). */
    readonly softKeyboardOpen?: boolean;
  },
): ComposerKeyAction {
  if (event.isComposing || event.keyCode === 229 || event.repeat) return null;
  if (event.key === "Enter") {
    if (event.shiftKey || event.altKey) return "newline";
    if (event.mod) return "send-alternate";
    return state.softKeyboardOpen ? "newline" : "send";
  }
  if (event.key === "." && event.mod && state.running) return "stop";
  if (event.key === "Escape") return "blur";
  if (event.key === "ArrowUp" && state.empty && state.caretAtStart && !event.mod && !event.shiftKey && !event.altKey) return "recall";
  return null;
}

/** The text ↑ recalls: the newest message the user typed (not routine or agent messages). */
export function lastSentText(texts: ReadonlyArray<string>): string | null {
  for (let index = texts.length - 1; index >= 0; index -= 1) {
    const text = texts[index]!.trim();
    if (text) return texts[index]!;
  }
  return null;
}

/**
 * A Bot name cut to `max` characters (whole code points, trailing space and punctuation dropped,
 * then "…"), for one-line hints: a textarea's placeholder can't ellipsize, it wraps (QA-040).
 */
export function shortBotName(name: string, max: number): string {
  const points = Array.from(name.trim());
  if (points.length <= max) return points.join("");
  return `${points.slice(0, Math.max(1, max - 1)).join("").replace(/[\s,;:—–-]+$/u, "")}…`;
}

/**
 * The most characters a phone's composer placeholder holds on its one line: at 390 the field is
 * 234px and the hint's type about 8px a character, so 29 fit and 27 leave room for wide letters.
 */
export const PHONE_PLACEHOLDER_CHARS = 27;
/** Fewer characters than this of a name say nothing: the line drops the name instead. */
const MIN_NAME_CHARS = 6;

/**
 * `prefix` + the Bot's name + `ellipsis`, on one line of at most `maxLine` characters: the name cut
 * (its own "…" ends the line), or dropped when too little of it would show ("Deny and redirect…").
 */
function placeholderLine(prefix: string, botName: string, ellipsis: boolean, maxName: number, maxLine: number): string {
  const whole = Array.from(botName.trim()).length;
  const room = maxLine - Array.from(prefix).length - 1;
  if (whole <= Math.min(maxName, room - (ellipsis ? 1 : 0))) return `${prefix} ${botName.trim()}${ellipsis ? "…" : ""}`.replace(/…{2,}$/u, "…");
  const cut = Math.min(maxName, room);
  if (cut < MIN_NAME_CHARS) return `${prefix}${ellipsis ? "…" : ""}`;
  return `${prefix} ${shortBotName(botName, cut)}`;
}

/**
 * The composer's hint, "Message Chief of Staff", or while the Bot works "Steer …" or "Queue a
 * follow-up for …"; `maxName` keeps it on one line where the box is narrow (phones), and so does
 * `maxLine` for the whole line (PHONE_PLACEHOLDER_CHARS: a long lead-in leaves the name less room).
 */
export function composerPlaceholder(botName: string, dispatch: ComposerDispatch, maxName = 48, maxLine = Number.POSITIVE_INFINITY): string {
  if (dispatch === "steer") return placeholderLine("Steer", botName, true, maxName, maxLine);
  if (dispatch === "queue") return placeholderLine("Queue a follow-up for", botName, true, maxName, maxLine);
  return placeholderLine("Message", botName, false, maxName, maxLine);
}

/**
 * While only approvals hold the turn, Enter denies them and steers the message in (T3 #21503,
 * research 29 WP7): the send button says so, and once words are typed so does the hint by the
 * field. ⌘↵ still queues.
 */
export const REDIRECT_SEND_LABEL = "Deny and send";
/**
 * The empty field's words while a send would deny the waiting cards (QA Q-02): said before you type,
 * as the guide and the README shot promise, "Deny and redirect Chief of Staff…".
 */
export function redirectPlaceholder(botName: string, maxName = 48, targets?: RedirectTargets, maxLine = Number.POSITIVE_INFINITY): string {
  // Some cards stay (a handoff in front): it says how many of the waiting ones the send denies.
  const which = targets !== undefined && targets.leaves > 0 && targets.denies.length > 0 ? `Deny ${targets.denies.length} of ${targets.denies.length + targets.leaves}` : "Deny";
  return placeholderLine(`${which} and redirect`, botName, true, maxName, maxLine);
}
/** The phone's visible cue while a send would deny (it has no keyboard hint and no ⌘↵). */
export const REDIRECT_PHONE_HINT = "Sending denies the waiting request";

/**
 * What a "Deny and send" denies (review WP4 r1: with a handoff in front and an approval behind it,
 * the hint must not read as if the card in view were the one denied): the denied requests' labels
 * (bot-kit `decisionLabel`), and how many other waiting requests a send leaves as they are.
 */
export interface RedirectTargets {
  readonly denies: ReadonlyArray<string>;
  readonly leaves: number;
}

/**
 * The line under the field once words are typed: the phone's cue, and on any width when a send
 * leaves another card waiting, which request it denies by name ("Sending denies Run a command").
 */
export function redirectDeniesLine(targets?: RedirectTargets): string {
  const denies = targets?.denies ?? [];
  if ((targets?.leaves ?? 0) === 0) return denies.length > 1 ? `Sending denies all ${denies.length} waiting requests` : REDIRECT_PHONE_HINT;
  const [first] = denies;
  if (first === undefined) return REDIRECT_PHONE_HINT;
  return denies.length === 1 ? `Sending denies ${first}` : `Sending denies ${first} and ${denies.length - 1} more`;
}

/**
 * Whether the composer holds new words since a redirect's send: anything in the field but the sent
 * text itself (its clearing may not be on screen yet). Equality, not a substring: "and" typed anew
 * is new words even though the sent message contains it.
 */
export const draftChangedSince = (field: string, sent: string): boolean => field.trim() !== "" && field.trim() !== sent.trim();
