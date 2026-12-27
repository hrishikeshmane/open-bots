import { describe, expect, it } from "vite-plus/test";

import {
  cleanupContext,
  recordingLimitOf,
  throwIfVoiceTranscriptionAborted,
  toSpeechStatusView,
  VOICE_RECORDING_LIMIT_SECONDS,
  VoiceInputController,
  voiceInputBlocksSubmission,
  voiceInputFreezesEditor,
  VoiceTranscriptionError,
  type VoiceDraftSnapshot,
  type VoiceInputControllerDependencies,
  type VoiceInputState,
  type VoiceRecorder,
  type VoiceRecordOptions,
} from "./voice.ts";

function harness(initial: VoiceDraftSnapshot, extra: Partial<VoiceInputControllerDependencies> = {}) {
  let draft: VoiceDraftSnapshot | null = initial;
  const commits: Array<{ text: string; selection: { start: number; end: number } }> = [];
  const states: VoiceInputState[] = [];
  const records: Array<VoiceRecordOptions | undefined> = [];
  const recorder: VoiceRecorder = {
    uri: "voice:1",
    prepareToRecordAsync: async () => undefined,
    record: (options) => {
      records.push(options);
    },
    stop: async () => undefined,
  };
  const dependencies: VoiceInputControllerDependencies = {
    recorder,
    getTranscriber: () => ({
      prepare: async () => ({ locale: "en-US", transcribe: async () => "buy milk" }),
    }),
    requestPermission: async () => ({ granted: true, canAskAgain: true }),
    configureRecording: async () => undefined,
    releaseRecording: async () => undefined,
    deleteRecording: () => undefined,
    readDraft: () => draft,
    commitDraft: (text, selection) => {
      commits.push({ text, selection });
    },
    onStateChange: (state) => {
      states.push(state);
    },
    ...extra,
  };
  return {
    controller: new VoiceInputController(dependencies),
    commits,
    states,
    records,
    setDraft: (next: VoiceDraftSnapshot) => {
      draft = next;
    },
  };
}

const DRAFT: VoiceDraftSnapshot = {
  ownerKey: "bot:chat",
  text: "Remember to",
  selection: { start: 11, end: 11 },
};

describe("@open-bots/t3-adapter/voice", () => {
  // T3 v0.1.15 caps a recording at five minutes; T3 main dropped the cap and its export. The clock's
  // limit must be the one the controller hands the recorder, on either.
  it("reports the recording cap T3's controller hands the recorder", async () => {
    const { controller, records } = harness(DRAFT);
    await controller.start();
    expect(records).toHaveLength(1);
    expect(records[0]?.forDuration ?? null).toBe(VOICE_RECORDING_LIMIT_SECONDS);
    controller.cancel();
  });

  it("reads T3's cap only when it is a positive number of seconds", () => {
    expect(recordingLimitOf({ VOICE_RECORDING_LIMIT_SECONDS: 300 })).toBe(300);
    expect(recordingLimitOf({})).toBeNull();
    for (const value of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, "300", null]) expect(recordingLimitOf({ VOICE_RECORDING_LIMIT_SECONDS: value })).toBeNull();
  });

  it("re-exports T3's voice input", () => {
    const recording: VoiceInputState = { phase: "recording", error: null, errorAction: null };
    expect(voiceInputBlocksSubmission(recording)).toBe(true);
    expect(voiceInputFreezesEditor({ phase: "idle", error: null, errorAction: null })).toBe(false);
    const error = new VoiceTranscriptionError({ code: "cancelled", message: "x" });
    expect(error.code).toBe("cancelled");
    const aborted = new AbortController();
    aborted.abort();
    expect(() => throwIfVoiceTranscriptionAborted(aborted.signal)).toThrow(VoiceTranscriptionError);
  });

  it("commits a transcript into the draft and goes idle", async () => {
    const { controller, commits, states } = harness(DRAFT);
    await controller.start();
    expect(controller.currentState.phase).toBe("recording");
    await controller.stop();
    expect(commits).toEqual([
      { text: "Remember to buy milk", selection: { start: 20, end: 20 } },
    ]);
    expect(controller.currentState.phase).toBe("idle");
    expect(states.map((s) => s.phase)).toEqual(["preparing", "recording", "transcribing", "idle"]);
  });

  it("keeps an edit made mid-recording and adds the transcript after it", async () => {
    const { controller, commits, setDraft } = harness(DRAFT);
    await controller.start();
    // Typed at the end, so the caret went with it.
    setDraft({ ...DRAFT, text: "Remember to call", selection: { start: 16, end: 16 } });
    await controller.stop();
    expect(commits).toEqual([{ text: "Remember to call buy milk", selection: { start: 25, end: 25 } }]);
    expect(controller.currentState.phase).toBe("idle");
  });

  it("leaves the caret where the person moved it while the words were on their way", async () => {
    const { controller, commits, setDraft } = harness(DRAFT);
    await controller.start();
    setDraft({ ...DRAFT, selection: { start: 3, end: 3 } });
    await controller.stop();
    expect(commits).toEqual([{ text: "Remember to buy milk", selection: { start: 3, end: 3 } }]);
  });

  it("leaves another owner's draft alone", async () => {
    const { controller, commits, setDraft } = harness(DRAFT);
    await controller.start();
    setDraft({ ...DRAFT, ownerKey: "bot:other" });
    await controller.stop();
    expect(commits).toEqual([]);
    expect(controller.currentState.phase).toBe("error");
    expect(controller.currentState.error).toMatch(/draft changed/);
  });

  it("cleans the transcript up before it goes in, passing through post-processing", async () => {
    const seen: Array<{ transcript: string; draft: string }> = [];
    const { controller, commits, states } = harness(DRAFT, {
      postProcess: async (transcript, { draft }) => {
        seen.push({ transcript, draft: draft.text });
        return "buy oat milk.";
      },
    });
    await controller.start();
    await controller.stop();
    expect(seen).toEqual([{ transcript: "buy milk", draft: "Remember to" }]);
    expect(states.map((s) => s.phase)).toEqual(["preparing", "recording", "transcribing", "post-processing", "idle"]);
    expect(commits).toEqual([{ text: "Remember to buy oat milk.", selection: { start: 25, end: 25 } }]);
  });

  it("skips the cleanup pass on request: what was heard goes in", async () => {
    let skipped = false;
    const errors: unknown[] = [];
    const { controller, commits } = harness(DRAFT, {
      postProcess: () => new Promise<string>(() => undefined),
      onPostProcessingError: (error) => errors.push(error),
      onStateChange: (state) => {
        if (state.phase === "post-processing" && !skipped) {
          skipped = true;
          queueMicrotask(() => controller.skipPostProcessing());
        }
      },
    });
    await controller.start();
    await controller.stop();
    expect(commits).toEqual([{ text: "Remember to buy milk", selection: { start: 20, end: 20 } }]);
    expect(errors).toEqual([]);
    expect(controller.currentState.phase).toBe("idle");
  });

  it("puts the raw transcript in when cleanup fails, and says so once", async () => {
    const errors: unknown[] = [];
    const { controller, commits } = harness(DRAFT, {
      postProcess: () => Promise.reject(new Error("no text model")),
      onPostProcessingError: (error) => errors.push(error),
    });
    await controller.start();
    await controller.stop();
    expect(commits).toEqual([{ text: "Remember to buy milk", selection: { start: 20, end: 20 } }]);
    expect(errors).toHaveLength(1);
  });

  it("skips post-processing when the cleanup declines (returns null)", async () => {
    const { controller, states } = harness(DRAFT, { postProcess: () => null });
    await controller.start();
    await controller.stop();
    expect(states.map((s) => s.phase)).not.toContain("post-processing");
  });
});

describe("toSpeechStatusView", () => {
  const ready = {
    supported: true as const,
    state: "ready" as const,
    modelId: "m",
    model: "Parakeet",
    size: 731_357_568,
    supportsStreaming: true,
    supportsTranslation: false,
    acceleration: "auto" as const,
    benchmarkTier: "cpu" as const,
    modelUnloadTimeout: "min_15" as const,
    gpuDevices: [],
  };

  it("is ready in the person's language where the model has it, else what the model can do", () => {
    expect(toSpeechStatusView({ ...ready, languages: ["en", "de"], supportsLanguageDetection: true }, "de-AT")).toEqual({ kind: "ready", locale: "de", languages: ["en", "de"], supportsLanguageDetection: true });
    expect(toSpeechStatusView({ ...ready, languages: ["en", "de"], supportsLanguageDetection: true }, "ja-JP")).toEqual({ kind: "ready", locale: "auto", languages: ["en", "de"], supportsLanguageDetection: true });
    expect(toSpeechStatusView({ ...ready, languages: ["en"] }, "fr-FR")).toEqual({ kind: "ready", locale: "en", languages: ["en"], supportsLanguageDetection: false });
    expect(toSpeechStatusView(ready, "en-US")).toEqual({ kind: "ready", locale: "auto" });
  });

  it("names the model a server still has to download, or why it can't dictate", () => {
    expect(toSpeechStatusView({ ...ready, state: "missing-model" }, "en-US")).toEqual({
      kind: "needs-model",
      model: { id: "m", name: "Parakeet", sizeBytes: 731_357_568, state: "downloadable", downloadedBytes: null },
    });
    expect(toSpeechStatusView({ supported: false, reason: "No speech here" }, "en-US")).toEqual({ kind: "unavailable", reason: "No speech here" });
  });
});

describe("cleanupContext", () => {
  it("sends at most 1,024 characters each side of the caret, the selection moved to match", () => {
    const text = `${"a".repeat(2_000)}XY${"b".repeat(2_000)}`;
    const clipped = cleanupContext({ text, selection: { start: 2_000, end: 2_002 } });
    expect(clipped.text).toBe(`${"a".repeat(1_024)}XY${"b".repeat(1_024)}`);
    expect(clipped.selection).toEqual({ start: 1_024, end: 1_026 });
  });
});
