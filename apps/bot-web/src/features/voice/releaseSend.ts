/**
 * "Send when you let go" (settings-plus #25): after a real hold of the dictation key, letting go
 * sends the message once what you said is in the draft. Pure: the composer's events go in, and the
 * answer is whether to send now.
 *
 * It sends only on this path: the key that started the dictation went down, stayed down at least
 * HOLD_MS, came up, the dictation then wrote text into the draft, and it finished. Anything else
 * clears it, so it never sends after:
 *   - a tap (down and up under HOLD_MS: that is tap-to-toggle, and its second tap stops),
 *   - a start from the mic button (a click: there is no key press at all),
 *   - a keystroke or a click from the press until it finishes (you took over the draft),
 *   - a cancel, an error, another draft, the window losing the focus,
 *   - a dictation that heard nothing (it would send only what you had typed before).
 */
import { HOLD_MS } from "./useDictationShortcut";

export type ReleaseSendState =
  | { readonly phase: "off" }
  | { readonly phase: "holding"; readonly pressedAt: number }
  | { readonly phase: "armed" }
  | { readonly phase: "written" };

export type ReleaseSendEvent =
  /** The dictation key went down and started a dictation. */
  | { readonly type: "press"; readonly at: number }
  /** That key came up. */
  | { readonly type: "release"; readonly at: number }
  /** Any other key, a click or a tap anywhere, the window losing the focus. */
  | { readonly type: "input" }
  /** The dictation wrote the draft; `added`: it added words. */
  | { readonly type: "commit"; readonly added: boolean }
  /** The dictation is over (idle again). */
  | { readonly type: "finished" }
  /** Cancelled, failed, or moved to another draft. */
  | { readonly type: "cancel" };

export const RELEASE_SEND_OFF: ReleaseSendState = { phase: "off" };

/** The next state, and whether to send now. `enabled`: the setting is on. */
export function stepReleaseSend(state: ReleaseSendState, event: ReleaseSendEvent, enabled: boolean, holdMs: number = HOLD_MS): { readonly state: ReleaseSendState; readonly send: boolean } {
  const off = { state: RELEASE_SEND_OFF, send: false };
  if (!enabled) return off;
  switch (event.type) {
    case "press":
      return { state: { phase: "holding", pressedAt: event.at }, send: false };
    case "release":
      return state.phase === "holding" && event.at - state.pressedAt >= holdMs ? { state: { phase: "armed" }, send: false } : off;
    case "commit":
      return state.phase === "armed" && event.added ? { state: { phase: "written" }, send: false } : state.phase === "written" ? { state, send: false } : off;
    case "finished":
      return { state: RELEASE_SEND_OFF, send: state.phase === "written" };
    case "input":
    case "cancel":
      return off;
  }
}

/** Did a commit add words to the draft (more than whitespace)? */
export function addedWords(before: string, after: string): boolean {
  return after.trim().length > 0 && after.replace(/\s+/gu, " ").trim() !== before.replace(/\s+/gu, " ").trim();
}

/** Keys that are part of the chord or never type: they don't count as taking over the draft. */
export function isTakeoverKey(event: Pick<KeyboardEvent, "key" | "code" | "repeat">): boolean {
  if (event.repeat) return false;
  if (event.code === "KeyD") return false;
  return !["Meta", "Control", "Alt", "Shift", "CapsLock", "Fn", "OS"].includes(event.key);
}
