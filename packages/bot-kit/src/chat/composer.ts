/**
 * Composer rules, keyboard first (super users). Pure: the UI passes key facts in and gets one
 * action back, so web and future surfaces share the bindings.
 *
 *   Enter            send (while a run is active: steer if the provider can, else queue)
 *   ⌘/Ctrl+Enter     send the other way (queue instead of steer, or steer instead of queue)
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
}

export type ComposerKeyAction = "send" | "send-alternate" | "newline" | "stop" | "blur" | "recall" | null;

export function composerKeyAction(event: ComposerKey, state: { readonly empty: boolean; readonly running: boolean; readonly caretAtStart: boolean }): ComposerKeyAction {
  if (event.isComposing) return null;
  if (event.key === "Enter") {
    if (event.shiftKey || event.altKey) return "newline";
    return event.mod ? "send-alternate" : "send";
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

/** "Message Chief of Staff", or the run-time hint while a run is active. */
/**
 * A Bot name cut to `max` characters (whole code points, trailing space and punctuation dropped,
 * then "…"), for one-line hints: a textarea's placeholder can't ellipsize, it wraps (QA-040).
 */
export function shortBotName(name: string, max: number): string {
  const points = Array.from(name.trim());
  if (points.length <= max) return points.join("");
  return `${points.slice(0, Math.max(1, max - 1)).join("").replace(/[\s,;:—–-]+$/u, "")}…`;
}

/** The composer's hint; `maxName` keeps it on one line where the box is narrow (phones). */
export function composerPlaceholder(botName: string, dispatch: ComposerDispatch, maxName = 48): string {
  const name = shortBotName(botName, maxName);
  if (dispatch === "steer") return `Steer ${name}…`;
  if (dispatch === "queue") return `Queue a follow-up for ${name}…`;
  return `Message ${name}`;
}
