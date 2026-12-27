/**
 * Dictation, T3's way: the client runtime's voice-input controller, unchanged. The controller owns
 * the phases (preparing, recording, transcribing, post-processing, error), refuses a second
 * recording, and only ever edits the draft through `commitDraft`: it never sends. A draft edited
 * while it listened is left alone ("stale"). bot-web supplies the recorder (T3's PCM capture,
 * copied into bot-ui) and the transcriber; the presentation lives in `@open-bots/bot-kit/voice`.
 *
 * `makeVoice` is the server's speech-to-text (T3's `/api/voice/*`, scope orchestration:operate):
 * its status, the model it needs, the download, a recording's transcript and the optional cleanup
 * pass, all as plain types over T3's own voice-input requests.
 *
 * `resetVoiceInputGlobalsForTests` is not here: it lives in controller.ts, which T3's package
 * exports don't expose (only `./voice-input`).
 */
import "./english.ts";
export {
  VoiceInputController,
  voiceInputBlocksSubmission,
  VoiceTranscriptionError,
  throwIfVoiceTranscriptionAborted,
  type VoiceDraftSnapshot,
  type VoiceInputControllerDependencies,
  type VoiceInputPhase,
  type VoiceInputState,
  type VoiceRecorderStatus,
  type PreparedVoiceTranscription,
  type VoiceStreamingSession,
  type VoiceTranscriber,
  type VoiceTranscriptionErrorCode,
  type VoiceTranscriptionOptions,
} from "@t3tools/client-runtime/voice-input";

import * as voiceInput from "@t3tools/client-runtime/voice-input";
import { EnvironmentSupervisor } from "@t3tools/client-runtime/connection";
import { createEnvironmentCommand } from "@t3tools/client-runtime/state/runtime";
import {
  downloadEnvironmentSpeechModel,
  getEnvironmentSpeechModels,
  getEnvironmentSpeechStatus,
  postProcessEnvironmentTranscript,
  transcribeEnvironmentPcm,
  voiceInputBlocksSubmission,
  VoiceTranscriptionError,
  type VoiceInputState,
} from "@t3tools/client-runtime/voice-input";
import { DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS, type EnvironmentSpeechModel, type EnvironmentSpeechStatus } from "@t3tools/contracts/speech";
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { effectiveSpeechLanguage } from "@t3tools/shared/speech";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { wrapCommand } from "./commands.ts";
import type { T3Runtime } from "./runtime.ts";

/**
 * The longest one recording runs, in seconds, or null when T3 sets no limit. T3's controller hands
 * its recorder this cap at v0.1.15 (five minutes, `VOICE_RECORDING_LIMIT_SECONDS`); T3 main dropped
 * the cap and the export (upstream "remove the five-minute voice recording cap"). Read from the module
 * so the adapter compiles against both and the clock follows whichever T3 is pinned.
 */
export const VOICE_RECORDING_LIMIT_SECONDS: number | null = recordingLimitOf(voiceInput);

/** T3's recording cap from its voice-input module: a positive number of seconds, else null. */
export function recordingLimitOf(module: object): number | null {
  const value: unknown = (module as Record<string, unknown>)["VOICE_RECORDING_LIMIT_SECONDS"];
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

/** What the controller passes `record`: the cap at v0.1.15; nothing where T3 has no cap. */
export interface VoiceRecordOptions {
  readonly forDuration?: number;
}

/**
 * The recorder T3's controller drives. T3's own type at v0.1.15 is `record({ forDuration })`; T3
 * main's is `record()`. This one takes the options when they come, so a recorder bot-web or bot-ui
 * writes fits both: stop at `forDuration` when it is given, else run until `stop`.
 */
export interface VoiceRecorder {
  readonly uri: string | null;
  prepareToRecordAsync(signal?: AbortSignal): Promise<void>;
  record(options?: VoiceRecordOptions): void;
  stop(): Promise<void>;
}

/**
 * The field is read-only while dictation is busy. T3 dropped this alias (it was
 * `voiceInputBlocksSubmission` at .3348); we keep the name bot-web reads.
 */
export function voiceInputFreezesEditor(state: VoiceInputState): boolean {
  return voiceInputBlocksSubmission(state);
}

/** A speech model on the server. `downloadedBytes`: so far, while it downloads; else null. */
export interface SpeechModelView {
  readonly id: string;
  readonly name: string;
  readonly sizeBytes: number;
  readonly state: "downloadable" | "downloading" | "verifying" | "installed";
  readonly downloadedBytes: number | null;
}

/**
 * Can the server turn speech into text: yes, in `locale` (a language code, or "auto"); once it
 * has downloaded `model`; or not at all (`reason`, the server's words).
 */
export type SpeechStatusView =
  | {
      readonly kind: "ready";
      readonly locale: string;
      /** The languages the server's model transcribes, when it says (Settings › Voice › Language). */
      readonly languages?: ReadonlyArray<string>;
      readonly supportsLanguageDetection?: boolean;
    }
  | { readonly kind: "needs-model"; readonly model: SpeechModelView }
  | { readonly kind: "unavailable"; readonly reason: string };

/** `language`: what the person speaks (a BCP 47 tag like "en-US", or "auto"). */
export function toSpeechStatusView(status: EnvironmentSpeechStatus, language: string): SpeechStatusView {
  if (!status.supported) return { kind: "unavailable", reason: status.reason };
  if (status.state === "missing-model") {
    return { kind: "needs-model", model: { id: status.modelId, name: status.model, sizeBytes: status.size, state: "downloadable", downloadedBytes: null } };
  }
  const intent = language === "auto" ? "auto" : (language.split(/[-_]/u)[0] ?? "auto").toLowerCase();
  const locale = status.languages ? effectiveSpeechLanguage({ languages: status.languages, supportsLanguageDetection: status.supportsLanguageDetection ?? false }, intent) : "auto";
  return status.languages ? { kind: "ready", locale, languages: status.languages, supportsLanguageDetection: status.supportsLanguageDetection ?? false } : { kind: "ready", locale };
}

function toSpeechModelView(model: EnvironmentSpeechModel): SpeechModelView {
  return { id: model.id, name: model.name, sizeBytes: model.size, state: model.state, downloadedBytes: model.state === "downloading" ? (model.downloaded ?? 0) : null };
}

/** The draft around the caret (T3's cleanupContext): at most 1,024 characters each side of it. */
export function cleanupContext(draft: { readonly text: string; readonly selection: { readonly start: number; readonly end: number } }) {
  const limit = 1_024;
  const { text, selection } = draft;
  const start = Math.max(0, Math.min(selection.start, text.length));
  const end = Math.max(start, Math.min(selection.end, text.length));
  const before = text.slice(Math.max(0, start - limit), start);
  const selected = text.slice(start, Math.min(end, start + limit));
  return { text: before + selected + text.slice(end, end + limit), selection: { start: before.length, end: before.length + selected.length } };
}

const cancelled = () => new VoiceTranscriptionError({ code: "cancelled", message: "Voice input was cancelled." });

/** Stops `effect` when `signal` aborts (T3Command has no signal of its own). */
function abortable<A, E, R>(effect: Effect.Effect<A, E, R>, signal: AbortSignal | undefined) {
  if (signal === undefined) return effect;
  const aborted = Effect.callback<never, VoiceTranscriptionError>((resume) => {
    const abort = () => resume(Effect.fail(cancelled()));
    if (signal.aborted) return abort();
    signal.addEventListener("abort", abort, { once: true });
    return Effect.sync(() => signal.removeEventListener("abort", abort));
  });
  return Effect.raceFirst(effect, aborted);
}

const prepared = Effect.gen(function* () {
  const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
  const connection = Option.getOrNull(yield* SubscriptionRef.get(supervisor.prepared));
  if (connection === null) return yield* new VoiceTranscriptionError({ code: "unavailable", message: "The server connection isn't ready." });
  return connection;
});

type Draft = { readonly text: string; readonly selection: { readonly start: number; readonly end: number } };

export function makeVoice(rt: T3Runtime) {
  const { atomRuntime } = rt.core;

  const status = createEnvironmentCommand(atomRuntime, {
    label: "t3-adapter:voice:status",
    execute: (input: { readonly language: string }) =>
      prepared.pipe(
        Effect.flatMap(getEnvironmentSpeechStatus),
        Effect.map((value) => toSpeechStatusView(value, input.language)),
      ),
  });

  const model = createEnvironmentCommand(atomRuntime, {
    label: "t3-adapter:voice:model",
    execute: (input: { readonly modelId: string }) =>
      prepared.pipe(
        Effect.flatMap((connection) => getEnvironmentSpeechModels(connection)),
        Effect.map(({ models }) => {
          const found = models.find((candidate) => candidate.id === input.modelId);
          return found ? toSpeechModelView(found) : null;
        }),
      ),
  });

  const download = createEnvironmentCommand(atomRuntime, {
    label: "t3-adapter:voice:download-model",
    execute: (input: { readonly modelId: string }) =>
      prepared.pipe(
        Effect.flatMap((connection) => downloadEnvironmentSpeechModel(connection, input.modelId)),
        Effect.map(({ models }) => models.some((candidate) => candidate.id === input.modelId && candidate.state === "installed")),
      ),
  });

  const transcribe = createEnvironmentCommand(atomRuntime, {
    label: "t3-adapter:voice:transcribe",
    execute: (input: { readonly pcm: Uint8Array; readonly locale: string; readonly signal?: AbortSignal | undefined }) =>
      abortable(
        prepared.pipe(
          Effect.flatMap((connection) =>
            transcribeEnvironmentPcm(connection, input.pcm, { ...DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS, speechLanguage: input.locale }, () => input.signal?.aborted !== true),
          ),
          Effect.map((result) => result.text),
        ),
        input.signal,
      ),
  });

  const cleanUp = createEnvironmentCommand(atomRuntime, {
    label: "t3-adapter:voice:clean-up",
    execute: (input: { readonly transcript: string; readonly draft: Draft; readonly signal?: AbortSignal | undefined }) =>
      abortable(
        prepared.pipe(
          Effect.flatMap((connection) =>
            postProcessEnvironmentTranscript(
              connection,
              input.transcript,
              cleanupContext(input.draft),
              { speechCustomWords: [], speechPostProcessingPrompt: { mode: "default", customInstructions: "" } },
              () => input.signal?.aborted !== true,
            ),
          ),
          Effect.map((result) => result.text),
        ),
        input.signal,
      ),
  });

  type On<I> = I & { readonly environmentId: EnvironmentId };
  const split = <I extends object>({ environmentId, ...input }: On<I>) => ({ environmentId, input: input as unknown as I });
  const same = <A>(value: A) => value;
  return {
    /** Can the server dictate now, in which language, or which model it needs first. */
    status: wrapCommand(status, (input: On<{ readonly language: string }>) => split(input), same),
    /** One model's download progress (polled while it downloads), or null if the server has none by that id. */
    model: wrapCommand(model, (input: On<{ readonly modelId: string }>) => split(input), same),
    /** Downloads a model (resolves when it is done; true once it is installed). */
    downloadModel: wrapCommand(download, (input: On<{ readonly modelId: string }>) => split(input), same),
    /** A recording's text: `pcm` is 16 kHz mono float32 PCM (T3's capture), `locale` the status's. */
    transcribe: wrapCommand(transcribe, (input: On<{ readonly pcm: Uint8Array; readonly locale: string; readonly signal?: AbortSignal | undefined }>) => split(input), same),
    /** The transcript tidied by the server's text model (punctuation, fillers, spoken corrections). */
    cleanUp: wrapCommand(cleanUp, (input: On<{ readonly transcript: string; readonly draft: Draft; readonly signal?: AbortSignal | undefined }>) => split(input), same),
  };
}

export type T3Voice = ReturnType<typeof makeVoice>;
