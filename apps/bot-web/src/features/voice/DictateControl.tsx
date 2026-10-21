/**
 * The composer's dictation controls, laid out as T3 mobile's ComposerDictationControl: the mic
 * beside Send at rest; while listening a toolbar with Cancel at the start, the status line
 * ("Listening 0:07") in the middle and Done at the end; an error as one quiet line with a dismiss.
 *
 * Motion: one listening dot on T3's duty-cycled status pulse, behind motion-safe (reduced motion:
 * a still dot). Nothing else moves; the controls swap instantly (they're tapped, not watched).
 */
import type { VoiceComposerPresentation } from "@open-bots/bot-kit/voice";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { cn } from "@open-bots/bot-ui/lib/utils";
import type { VoiceInputPhase } from "@open-bots/t3-adapter/voice";
import { CheckIcon, MicIcon, XIcon } from "lucide-react";
import type { ReactNode } from "react";

/** T3's 44px hit area under a finger (the composer's other buttons have it). */
const COARSE_HIT = "relative pointer-coarse:after:absolute pointer-coarse:after:size-full pointer-coarse:after:min-h-11 pointer-coarse:after:min-w-11";

const PLAIN =
  "grid shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-row-hover hover:text-foreground disabled:opacity-50 disabled:hover:bg-transparent [&_svg]:size-4";

/** The mic (at rest, or after an error: tap to try again). */
export function DictateMic(props: { readonly phase: VoiceInputPhase; readonly disabled?: boolean | undefined; readonly onStart: () => void; readonly size?: "sm" | "md" }) {
  return (
    <button
      aria-label="Dictate"
      className={cn(PLAIN, COARSE_HIT, props.size === "md" ? "size-8" : "size-7 rounded-lg")}
      data-phase={props.phase}
      data-testid="composer-dictate"
      disabled={props.disabled}
      onClick={props.onStart}
      title="Dictate"
      type="button"
    >
      <MicIcon />
    </button>
  );
}

/** While it listens: Cancel · status · (`extra`, e.g. Stop) · Done. */
export function DictateToolbar(props: {
  readonly phase: VoiceInputPhase;
  readonly presentation: VoiceComposerPresentation;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
  readonly extra?: ReactNode;
}) {
  const { presentation } = props;
  const recording = props.phase === "recording";
  return (
    // `composer-dictate` while it listens too (the mic's place), with the phase.
    <div className="flex min-w-0 items-center gap-1.5" data-phase={props.phase} data-testid="composer-dictate">
      {presentation.leadingAction === "cancel" ? (
        <button aria-label="Cancel dictation" className={cn(PLAIN, COARSE_HIT, "size-8")} data-testid="dictate-cancel" onClick={props.onCancel} title="Cancel" type="button">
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
        {recording ? <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-destructive motion-safe:animate-status-pulse" /> : null}
        <span className="truncate">{presentation.statusLabel}</span>
      </div>
      {props.extra}
      {presentation.trailingAction === "confirm" ? (
        <button
          aria-label={presentation.confirmationEnabled ? "Done" : (presentation.statusLabel ?? "Starting")}
          className={cn(
            "relative isolate flex size-8 shrink-0 items-center justify-center rounded-full shadow-xs transition-colors duration-150 enabled:cursor-pointer disabled:cursor-default [&_svg]:pointer-events-none",
            presentation.confirmationEnabled ? "bg-message-action text-message-action-foreground hover:bg-message-action-hover" : "bg-control text-muted-foreground",
            COARSE_HIT,
          )}
          data-phase={props.phase}
          data-testid="dictate-confirm"
          disabled={!presentation.confirmationEnabled}
          onClick={props.onConfirm}
          title="Done"
          type="button"
        >
          {presentation.confirmationEnabled ? <CheckIcon aria-hidden="true" className="size-4" /> : <Spinner aria-hidden="true" className="size-4" />}
        </button>
      ) : null}
    </div>
  );
}

/** After an error: what happened, one line, and a dismiss. The mic stays for another try. */
export function DictateError(props: { readonly message: string; readonly onDismiss: () => void }) {
  return (
    <div className="flex min-w-0 items-center gap-1.5 px-2 pt-1 pb-1.5" data-kind="error" data-testid="dictate-status" role="status">
      <p className="min-w-0 flex-1 text-xs text-destructive-foreground">{props.message}</p>
      <button aria-label="Dismiss" className={cn(PLAIN, "size-6 rounded-md [&_svg]:size-3")} data-testid="dictate-dismiss" onClick={props.onDismiss} type="button">
        <XIcon />
      </button>
    </div>
  );
}
