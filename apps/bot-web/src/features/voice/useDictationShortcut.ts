/**
 * ⌘D (Ctrl+D off a Mac) dictates: T3 web's useDictationShortcut in its "auto" mode, the chord
 * fixed. A tap starts listening and the next tap finishes; held past HOLD_MS it is hold-to-talk,
 * and letting go finishes. Esc cancels while it listens. Key repeat is ignored.
 *
 * Several composers can be mounted; the busy one owns the chord, then the one whose field has the
 * focus (T3's ownsShortcut order), else the latest. The browser's
 * own ⌘D (bookmark the page) is taken over. It stands down while the Settings modal (or any
 * dialog) is open, and during an IME composition.
 */
import { isMacPlatform } from "@open-bots/bot-ui/lib/utils";
import type { VoiceInputPhase } from "@open-bots/t3-adapter/voice";
import { useEffect, useRef, type RefObject } from "react";

/** Held longer than this, letting go finishes (T3's HOLD_THRESHOLD_MS). */
export const HOLD_MS = 300;

export interface ShortcutSpeech {
  readonly available: boolean;
  readonly phase: VoiceInputPhase;
  readonly start: (how: { readonly byKeyboard: boolean }) => Promise<void>;
  readonly stop: () => Promise<void> | void;
  readonly cancel: () => void;
  /** The composer's field: while it has the focus, ⌘D dictates there. */
  readonly field?: RefObject<HTMLElement | null> | undefined;
  /**
   * The key that started a dictation went down ("press") and came up ("release"), or the window
   * lost the focus while it was held ("blur"): Send when you let go reads these (releaseSend.ts).
   */
  readonly onHold?: ((event: { readonly type: "press" | "release" | "blur"; readonly at: number }) => void) | undefined;
}

const targets = new Map<symbol, () => ShortcutSpeech>();
const busy = (phase: VoiceInputPhase) => phase !== "idle" && phase !== "error";

function owner(): symbol | null {
  const entries = [...targets];
  const focused = ([, read]: (typeof entries)[number]) => read().field?.current?.contains(document.activeElement) === true;
  return (entries.find(([, read]) => busy(read().phase)) ?? entries.find(focused) ?? entries.at(-1))?.[0] ?? null;
}

const dialogOpen = () => document.querySelector("[data-app-modal], [role='dialog'], [role='alertdialog']") !== null;

/** Whether ⌘D would start dictating now (the shortcut sheet's Dictate row, voice/register.ts). */
export function dictationReady(): boolean {
  const id = owner();
  return id !== null && targets.get(id)!().available && !dialogOpen();
}

/** A ⌘D tap the composer's own handler didn't take: starts dictating where it would. */
export function dictateNow(): void {
  const id = owner();
  const live = id === null ? null : targets.get(id)!();
  if (live?.available && !busy(live.phase)) void live.start({ byKeyboard: true });
}

/** ⌘D or Ctrl+D (the physical D key, whatever the layout types). */
export function isDictationChord(event: Pick<KeyboardEvent, "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">, mac = isMacPlatform(navigator.platform)): boolean {
  if (event.code !== "KeyD" || event.altKey || event.shiftKey) return false;
  return mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}

export function useDictationShortcut(speech: ShortcutSpeech): void {
  const id = useRef(Symbol("dictation"));
  const current = useRef(speech);
  current.current = speech;

  useEffect(() => {
    const self = id.current;
    targets.set(self, () => current.current);
    let pressed: { readonly at: number; readonly starting: Promise<void>; readonly generation: number } | null = null;
    let generation = 0;

    const finish = (event: KeyboardEvent | null) => {
      const press = pressed;
      if (press === null || (event !== null && event.code !== "KeyD" && event.key !== "Meta" && event.key !== "Control")) return;
      pressed = null;
      const at = performance.now();
      current.current.onHold?.({ type: event === null ? "blur" : "release", at });
      if (at - press.at < HOLD_MS) return;
      void press.starting.then(() => {
        if (generation === press.generation && current.current.phase === "recording") return current.current.stop();
      });
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (owner() !== self || event.isComposing || event.keyCode === 229 || event.defaultPrevented) return;
      const live = current.current;
      if (event.key === "Escape" && (pressed !== null || busy(live.phase))) {
        event.preventDefault();
        event.stopImmediatePropagation();
        pressed = null;
        generation += 1;
        live.cancel();
        return;
      }
      if (!isDictationChord(event)) return;
      const idle = !busy(live.phase);
      if (idle && (!live.available || dialogOpen())) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat || (!idle && live.phase !== "recording")) return;
      // macOS may drop the D keyup while ⌘ is held: a new press always starts over.
      pressed = null;
      generation += 1;
      if (live.phase === "recording") {
        void live.stop();
        return;
      }
      const at = performance.now();
      live.onHold?.({ type: "press", at });
      pressed = { at, generation, starting: live.start({ byKeyboard: true }) };
    };
    const onBlur = () => finish(null);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", finish, true);
    window.addEventListener("blur", onBlur);
    return () => {
      targets.delete(self);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", finish, true);
      window.removeEventListener("blur", onBlur);
    };
  }, []);
}
