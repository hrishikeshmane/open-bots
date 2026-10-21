/**
 * Dictation, T3's way: the client runtime's voice-input controller, unchanged (Voice M1). The
 * controller owns the phases (preparing, recording, transcribing, error), refuses a second
 * recording, and only ever edits the draft through `commitDraft`: it never sends. A draft edited
 * while it listened is left alone ("stale"). bot-web supplies the recorder and transcriber (the
 * browser's speech recognition) and the presentation lives in `@open-bots/bot-kit/voice`.
 *
 * `resetVoiceInputGlobalsForTests` is not here: it lives in controller.ts, which T3's package
 * exports don't expose (only `./voice-input`).
 */
export {
  VoiceInputController,
  VOICE_RECORDING_LIMIT_SECONDS,
  voiceInputBlocksSubmission,
  voiceInputFreezesEditor,
  VoiceTranscriptionError,
  throwIfVoiceTranscriptionAborted,
  type VoiceDraftSnapshot,
  type VoiceInputControllerDependencies,
  type VoiceInputPhase,
  type VoiceInputState,
  type VoiceRecorder,
  type VoiceRecorderStatus,
  type PreparedVoiceTranscription,
  type VoiceTranscriber,
  type VoiceTranscriptionErrorCode,
  type VoiceTranscriptionOptions,
} from "@t3tools/client-runtime/voice-input";
