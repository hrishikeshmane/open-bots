/**
 * The composer's dictation controls, laid out as T3 mobile's ComposerDictationControl: the mic
 * beside Send at rest; while listening a pill with Cancel at the start, the live waveform and the
 * clock in the middle and Done at the end (T3 web's VoiceInputPill); while the server tidies the
 * transcript, "Cleaning it up" and Skip; an error as one quiet line with a dismiss.
 *
 * At rest the mic is either the ghost one beside Send, or (`accent`) the filled circle in the Bot's
 * colour that stands in Send's place while the composer is empty: OpenBots has no voice chat, so
 * Grok's voice circle starts dictation, as its group chats' mic circle does.
 *
 * Motion (Emil): the waveform is a canvas painted every frame from the microphone level
 * (bot-ui VoiceWaveform), never React state, so nothing re-renders while you talk; the clock is
 * its own small component. Tapped, the pill enters from the mic's end of the row (opacity and
 * scale 0.97, --duration-enter on --ease-out; reduced motion: the fade only). Started with ⌘D it
 * appears at once: a keyboard action is never animated. When it ends the pill stays TOOLBAR_EXIT_MS
 * to fade out the same way, quicker than it came (--duration-exit); a ⌘D one goes at once, as it
 * came (useDictateToolbar). The browser's speech route has no audio
 * level, so its pill keeps the listening dot on T3's duty-cycled status pulse.
 */
import type { VoiceComposerPresentation } from "@open-bots/bot-kit/voice";
import { formatVoiceElapsed, resolveVoiceComposerPresentation } from "@open-bots/bot-kit/voice";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { VoiceWaveform } from "@open-bots/bot-ui/voice/VoiceWaveform";
import { VOICE_RECORDING_LIMIT_SECONDS, type VoiceInputPhase, type VoiceInputState } from "@open-bots/t3-adapter/voice";
import { CheckIcon, MicIcon, XIcon } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";

import { readCssDuration } from "../../lib/cssTime";
import { liveRecording } from "./liveRecording";

/** T3's 44px hit area under a finger (the composer's other buttons have it). */
const COARSE_HIT = "relative pointer-coarse:after:absolute pointer-coarse:after:size-full pointer-coarse:after:min-h-11 pointer-coarse:after:min-w-11";

/** `press`: a pointer press sinks it to --motion-press over --duration-press (its colours ease too). */
const PLAIN =
  "press grid shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-row-hover hover:text-foreground disabled:opacity-50 disabled:hover:bg-transparent [&_svg]:size-4";
/** The Bot's colour and its ink (Settings › Appearance › Accent; neutral: the primary pill's white). */
const ACCENT = "press grid shrink-0 place-items-center rounded-full bg-(--user-accent) text-(--user-accent-fg) disabled:opacity-50 [&_svg]:size-4";

/** The pill's entrance from the mic's end of the row (tapped starts only). */
const ENTER =
  "origin-right transition-[opacity,scale] duration-(--duration-enter) ease-(--ease-out) starting:scale-[0.97] starting:opacity-0 motion-reduce:transition-opacity";

/** Its exit, toward the same end: --duration-exit (150 ms). */
const LEAVE =
  "pointer-events-none origin-right scale-[0.97] opacity-0 transition-[opacity,scale] duration-(--duration-exit) ease-out motion-reduce:scale-100 motion-reduce:transition-opacity";

/** --duration-exit's value where the theme isn't loaded (tests); the timer reads the token itself. */
export const TOOLBAR_EXIT_MS = 150;

/**
 * What the toolbar shows: the dictation while it runs (`active`), then for TOOLBAR_EXIT_MS the one
 * that just ended, `leaving`, so the pill fades out instead of vanishing. A ⌘D start leaves at once.
 */
export function useDictateToolbar(active: VoiceInputState | null): { readonly phase: VoiceInputPhase; readonly presentation: VoiceComposerPresentation; readonly leaving: boolean } | null {
  // Derived while rendering, not in an effect: the toolbar must never unmount in between, or its
  // exit would play on a new element that has nothing to fade from.
  const [held, setHeld] = useState<{ readonly state: VoiceInputState; readonly byKeyboard: boolean } | null>(null);
  const [leaving, setLeaving] = useState<VoiceInputState | null>(null);
  if (active !== null && held?.state !== active) setHeld({ state: active, byKeyboard: liveRecording.current()?.byKeyboard ?? held?.byKeyboard ?? false });
  if (active !== null && leaving !== null) setLeaving(null);
  if (active === null && held !== null) {
    setHeld(null);
    if (!held.byKeyboard) setLeaving(held.state);
  }
  useEffect(() => {
    if (leaving === null) return;
    const timer = setTimeout(() => setLeaving(null), readCssDuration("--duration-exit", TOOLBAR_EXIT_MS));
    return () => clearTimeout(timer);
  }, [leaving]);
  const shown = active ?? (held === null ? leaving : held.byKeyboard ? null : held.state);
  const presentation = useMemo(() => (shown === null ? null : resolveVoiceComposerPresentation(shown, 0)), [shown]);
  return shown === null || presentation === null ? null : { phase: shown.phase, presentation, leaving: active === null };
}

/**
 * The mic (at rest, or after an error: tap to try again). `accent`: the filled circle that stands
 * in Send's place in an empty composer. `testId: false` for a copy kept mounted but hidden.
 */
export function DictateMic(props: {
  readonly phase: VoiceInputPhase;
  readonly disabled?: boolean | undefined;
  readonly onStart: () => void;
  /** Its box (the composer's slot size): 28px in the pill, 32px in T3's box. */
  readonly className?: string | undefined;
  readonly variant?: "ghost" | "accent";
  readonly testId?: false | undefined;
}) {
  return (
    <button
      aria-label="Dictate"
      className={cn(props.variant === "accent" ? ACCENT : PLAIN, COARSE_HIT, "size-8", props.className)}
      data-phase={props.phase}
      data-testid={props.testId === false ? undefined : "composer-dictate"}
      data-variant={props.variant ?? "ghost"}
      disabled={props.disabled}
      onClick={() => props.onStart()}
      title={`Dictate (${isMac() ? "⌘D" : "Ctrl+D"}, hold to talk)`}
      type="button"
    >
      <MicIcon />
    </button>
  );
}

/** While it listens: Cancel · waveform and clock · (`extra`, e.g. Stop) · Done; while it cleans up, Skip. */
export function DictateToolbar(props: {
  readonly phase: VoiceInputPhase;
  readonly presentation: VoiceComposerPresentation;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
  readonly extra?: ReactNode;
  /** It ended: fading out (useDictateToolbar), nothing in it answers. */
  readonly leaving?: boolean | undefined;
}) {
  const { presentation } = props;
  const recording = props.phase === "recording";
  const live = liveRecording.current();
  return (
    // `composer-dictate` while it listens too (the mic's place), with the phase.
    <div
      className={cn("flex min-w-0 items-center gap-1.5", props.leaving ? LEAVE : live?.byKeyboard ? null : ENTER)}
      data-leaving={props.leaving || undefined}
      data-phase={props.phase}
      data-testid="composer-dictate"
      inert={props.leaving || undefined}
    >
      {presentation.leadingAction === "cancel" ? (
        <button aria-label="Cancel dictation" className={cn(PLAIN, COARSE_HIT, "size-8")} data-testid="dictate-cancel" onClick={props.onCancel} title="Cancel (Esc)" type="button">
          <XIcon />
        </button>
      ) : null}
      <div
        aria-live={recording ? "off" : "polite"}
        className="flex min-w-0 flex-1 items-center justify-center gap-2 text-sm text-muted-foreground tabular-nums"
        data-kind="active"
        data-testid="dictate-status"
        role="status"
      >
        {recording && live?.metered ? (
          <VoiceWaveform className="enter-fade" readLevel={liveRecording.level} />
        ) : recording ? (
          <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-destructive motion-safe:animate-status-pulse" />
        ) : null}
        {recording ? (
          <>
            <span className="sr-only">Listening </span>
            <RecordingClock />
          </>
        ) : (
          <span className="truncate">{presentation.statusLabel}</span>
        )}
      </div>
      {props.extra}
      {presentation.trailingAction === "skip" ? (
        <button
          className={cn(PLAIN, COARSE_HIT, "h-8 px-3 text-sm font-medium")}
          data-phase={props.phase}
          data-testid="dictate-skip"
          onClick={props.onConfirm}
          title="Use what you said as heard"
          type="button"
        >
          Skip
        </button>
      ) : presentation.trailingAction === "confirm" ? (
        <button
          aria-label={presentation.confirmationEnabled ? "Done" : (presentation.statusLabel ?? "Starting")}
          className={cn(
            "press relative isolate flex size-8 shrink-0 items-center justify-center rounded-full shadow-xs enabled:cursor-pointer disabled:cursor-default [&_svg]:pointer-events-none",
            presentation.confirmationEnabled ? "bg-message-action text-message-action-foreground hover:bg-message-action-hover" : "bg-control text-muted-foreground",
            COARSE_HIT,
          )}
          data-phase={props.phase}
          data-testid="dictate-confirm"
          disabled={!presentation.confirmationEnabled}
          onClick={props.onConfirm}
          title={presentation.confirmationEnabled ? `Done (${isMac() ? "⌘D" : "Ctrl+D"})` : undefined}
          type="button"
        >
          {presentation.confirmationEnabled ? <CheckIcon aria-hidden="true" className="size-4" /> : <Spinner aria-hidden="true" className="size-4" />}
        </button>
      ) : null}
    </div>
  );
}

const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/u.test(navigator.platform);

/** "0:07" since the microphone opened (its own timer: the composer doesn't re-render for it). */
function RecordingClock() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const tick = () => {
      const startedAt = liveRecording.current()?.startedAt ?? null;
      const elapsed = startedAt === null ? 0 : Math.max(0, Math.floor((performance.now() - startedAt) / 1000));
      // The clock stops at T3's cap, where the recording ends; T3 main has none.
      setSeconds(VOICE_RECORDING_LIMIT_SECONDS === null ? elapsed : Math.min(VOICE_RECORDING_LIMIT_SECONDS, elapsed));
    };
    tick();
    const id = setInterval(tick, 250);
    return () => clearInterval(id);
  }, []);
  return (
    <span className="shrink-0 text-xs" data-testid="dictate-clock">
      {formatVoiceElapsed(seconds)}
    </span>
  );
}

/**
 * After an error, in the toolbar's place and shape (T3's VoiceInputErrorPill): Dismiss where Cancel
 * was, what happened in one line, and `retry` (the mic) where Done was.
 */
export function DictateError(props: { readonly message: string; readonly onDismiss: () => void; readonly retry?: ReactNode }) {
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <button aria-label="Dismiss" className={cn(PLAIN, COARSE_HIT, "size-8")} data-testid="dictate-dismiss" onClick={props.onDismiss} title="Dismiss (Esc)" type="button">
        <XIcon />
      </button>
      <p className="min-w-0 flex-1 truncate text-center text-xs text-destructive-foreground" data-kind="error" data-testid="dictate-status" role="status" title={props.message}>
        {props.message}
      </p>
      {props.retry}
    </div>
  );
}
