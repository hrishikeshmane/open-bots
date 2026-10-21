import { describe, expect, it } from "vite-plus/test";

import {
  throwIfVoiceTranscriptionAborted,
  VOICE_RECORDING_LIMIT_SECONDS,
  VoiceInputController,
  voiceInputBlocksSubmission,
  voiceInputFreezesEditor,
  VoiceTranscriptionError,
  type VoiceDraftSnapshot,
  type VoiceInputControllerDependencies,
  type VoiceInputState,
  type VoiceRecorder,
} from "./voice.ts";

function harness(initial: VoiceDraftSnapshot) {
  let draft: VoiceDraftSnapshot | null = initial;
  const commits: Array<{ text: string; selection: { start: number; end: number } }> = [];
  const states: VoiceInputState[] = [];
  const recorder: VoiceRecorder = {
    uri: "voice:1",
    prepareToRecordAsync: async () => undefined,
    record: () => undefined,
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
  };
  return {
    controller: new VoiceInputController(dependencies),
    commits,
    states,
    setDraft: (next: VoiceDraftSnapshot) => {
      draft = next;
    },
  };
}

const DRAFT: VoiceDraftSnapshot = {
  ownerKey: "bot:chat",
  text: "Remember to",
  selection: { start: 11, end: 11 },
  revision: 1,
};

describe("@open-bots/t3-adapter/voice", () => {
  it("re-exports T3's voice input", () => {
    expect(VOICE_RECORDING_LIMIT_SECONDS).toBe(300);
    const recording: VoiceInputState = { phase: "recording", error: null, errorAction: null };
    expect(voiceInputBlocksSubmission(recording)).toBe(true);
    expect(voiceInputFreezesEditor({ phase: "idle", error: null, errorAction: null })).toBe(false);
    const error = new VoiceTranscriptionError("cancelled", "x");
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

  it("leaves a draft edited mid-recording alone", async () => {
    const { controller, commits, setDraft } = harness(DRAFT);
    await controller.start();
    setDraft({ ...DRAFT, text: "Remember to call", revision: 2 });
    await controller.stop();
    expect(commits).toEqual([]);
    expect(controller.currentState.phase).toBe("error");
    expect(controller.currentState.error).toMatch(/draft changed/);
  });
});
