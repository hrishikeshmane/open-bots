/**
 * What the composer shows for each dictation phase: which buttons, whether Send shows, the status
 * line. A port of T3 Code's mobile `apps/mobile/src/features/voice-input/voiceInputPresentation.ts`
 * (same shape and logic), with our words: "Starting", "Listening 0:07", "Writing it down",
 * "Cleaning it up". The cleanup pass can be skipped (T3 web's Skip): its trailing action is "skip",
 * which keeps the raw transcript. `VoiceInputStateLike` mirrors the adapter's `VoiceInputState`
 * (bot-kit doesn't import T3).
 */
export type VoiceInputStateLike = {
  readonly phase: "idle" | "preparing" | "recording" | "transcribing" | "post-processing" | "error";
  readonly error: string | null;
  readonly errorAction: "retry" | "settings" | null;
};

export type VoiceComposerPresentation = {
  readonly leadingAction: "cancel" | null;
  readonly trailingAction: "mic" | "confirm" | "skip";
  readonly showsSend: boolean;
  readonly statusKind: "active" | "error" | null;
  readonly statusLabel: string | null;
  readonly confirmationEnabled: boolean;
};

/** Seconds as "m:ss" ("0:07", "1:04"). */
export function formatVoiceElapsed(elapsedSeconds: number): string {
  const seconds = Math.max(0, Math.floor(Number.isFinite(elapsedSeconds) ? elapsedSeconds : 0));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function resolveVoiceComposerPresentation(state: VoiceInputStateLike, elapsedSeconds: number): VoiceComposerPresentation {
  switch (state.phase) {
    case "idle":
      return { leadingAction: null, trailingAction: "mic", showsSend: true, statusKind: null, statusLabel: null, confirmationEnabled: false };
    case "error":
      return { leadingAction: null, trailingAction: "mic", showsSend: true, statusKind: "error", statusLabel: state.error, confirmationEnabled: false };
    case "preparing":
      return { leadingAction: "cancel", trailingAction: "confirm", showsSend: false, statusKind: "active", statusLabel: "Starting", confirmationEnabled: false };
    case "recording":
      return { leadingAction: "cancel", trailingAction: "confirm", showsSend: false, statusKind: "active", statusLabel: `Listening ${formatVoiceElapsed(elapsedSeconds)}`, confirmationEnabled: true };
    case "transcribing":
      return { leadingAction: "cancel", trailingAction: "confirm", showsSend: false, statusKind: "active", statusLabel: "Writing it down", confirmationEnabled: false };
    case "post-processing":
      return { leadingAction: "cancel", trailingAction: "skip", showsSend: false, statusKind: "active", statusLabel: "Cleaning it up", confirmationEnabled: true };
  }
}
