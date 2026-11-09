// Ported from T3 Code's apps/mobile/src/features/voice-input/voiceInputPresentation.test.ts.
import { describe, expect, it } from "vite-plus/test";

import { formatVoiceElapsed, resolveVoiceComposerPresentation } from "./presentation.ts";

describe("resolveVoiceComposerPresentation", () => {
  it("maps voice states to stable composer actions", () => {
    expect(resolveVoiceComposerPresentation({ phase: "idle", error: null, errorAction: null }, 0)).toEqual({
      leadingAction: null,
      trailingAction: "mic",
      showsSend: true,
      statusKind: null,
      statusLabel: null,
      confirmationEnabled: false,
    });
    expect(resolveVoiceComposerPresentation({ phase: "preparing", error: null, errorAction: null }, 0)).toEqual({
      leadingAction: "cancel",
      trailingAction: "confirm",
      showsSend: false,
      statusKind: "active",
      statusLabel: "Starting",
      confirmationEnabled: false,
    });
    expect(resolveVoiceComposerPresentation({ phase: "recording", error: null, errorAction: null }, 64)).toMatchObject({
      leadingAction: "cancel",
      trailingAction: "confirm",
      showsSend: false,
      statusLabel: "Listening 1:04",
      confirmationEnabled: true,
    });
    expect(resolveVoiceComposerPresentation({ phase: "recording", error: null, errorAction: null }, 7.9).statusLabel).toBe("Listening 0:07");
    expect(resolveVoiceComposerPresentation({ phase: "transcribing", error: null, errorAction: null }, 0)).toMatchObject({
      showsSend: false,
      statusLabel: "Writing it down",
      confirmationEnabled: false,
    });
    // The cleanup pass offers Skip (the raw transcript goes in), so its trailing action is live.
    expect(resolveVoiceComposerPresentation({ phase: "post-processing", error: null, errorAction: null }, 0)).toMatchObject({
      leadingAction: "cancel",
      trailingAction: "skip",
      showsSend: false,
      statusLabel: "Cleaning it up",
      confirmationEnabled: true,
    });
    expect(resolveVoiceComposerPresentation({ phase: "error", error: "Microphone unavailable", errorAction: "retry" }, 0)).toMatchObject({
      leadingAction: null,
      trailingAction: "mic",
      showsSend: true,
      statusKind: "error",
      statusLabel: "Microphone unavailable",
    });
  });

  it("formats elapsed time, never negative", () => {
    expect(formatVoiceElapsed(-3)).toBe("0:00");
    expect(formatVoiceElapsed(Number.NaN)).toBe("0:00");
    expect(formatVoiceElapsed(600)).toBe("10:00");
  });
});
