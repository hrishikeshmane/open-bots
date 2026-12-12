/**
 * Dictation through the OpenBots server (T3's speech-to-text, `t3.voice`): what the server says it
 * can do, its one-time model download, and the recorder and transcriber T3's controller drives.
 *
 * The recorder is T3 web's PCM capture (bot-ui voice/browserPcmCapture: getUserMedia into an
 * AudioWorklet that meters the level and resamples to 16 kHz); the transcriber posts the recording
 * to the server. This runs in every browser with getUserMedia and AudioWorklet, phones included.
 *
 * Per server, app-wide (the model and the download are the server's, not one composer's): the last
 * status, the download in progress, "Not now" to setting it up (then the browser's speech is the
 * fallback, this session), and whether the cleanup pass failed (then it is skipped, this session).
 */
import { createBrowserPcmCapture } from "@open-bots/bot-ui/voice/browserPcmCapture";
import type { EnvironmentId } from "@open-bots/t3-adapter";
import { throwIfVoiceTranscriptionAborted, VoiceTranscriptionError, type SpeechModelView, type SpeechStatusView } from "@open-bots/t3-adapter/voice";
import { useSyncExternalStore } from "react";

import { t3 } from "../../connection/client";
import { runCommand } from "../../lib/commands";
import { liveRecording } from "./liveRecording";
import { microphoneToOpen } from "./microphones";
import { readVoicePrefs } from "./voicePrefs";

export type ServerSpeechStatus = SpeechStatusView | "unreachable" | "unknown";

export interface ModelSetup {
  readonly model: SpeechModelView;
  readonly downloading: boolean;
  readonly error: string | null;
}

export interface ServerSpeechState {
  readonly status: ServerSpeechStatus;
  readonly setup: ModelSetup | null;
  readonly setupDeclined: boolean;
  readonly cleanupFailed: boolean;
}

const INITIAL: ServerSpeechState = { status: "unknown", setup: null, setupDeclined: false, cleanupFailed: false };
const states = new Map<EnvironmentId, ServerSpeechState>();
const probes = new Map<EnvironmentId, Promise<SpeechStatusView | "unreachable">>();
const listeners = new Set<() => void>();

const read = (environmentId: EnvironmentId | null): ServerSpeechState => (environmentId === null ? INITIAL : (states.get(environmentId) ?? INITIAL));

function update(environmentId: EnvironmentId, change: (state: ServerSpeechState) => ServerSpeechState): void {
  states.set(environmentId, change(read(environmentId)));
  for (const listener of [...listeners]) listener();
}

export function serverSpeechState(environmentId: EnvironmentId | null): ServerSpeechState {
  return read(environmentId);
}

export function useServerSpeech(environmentId: EnvironmentId | null): ServerSpeechState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => read(environmentId),
    () => INITIAL,
  );
}

/**
 * The language dictated in: the one chosen in Settings › Voice, else ("auto") the browser's own.
 * The server picks the nearest its model has.
 */
export function speechLanguage(chosen: string = readVoicePrefs().language): string {
  if (chosen !== "auto") return chosen;
  return (typeof navigator !== "undefined" && navigator.language) || "auto";
}

/**
 * What the server can do now. One probe per server is shared; `refresh` asks again (every start
 * does, so a model downloaded elsewhere is picked up). A failure (no speech API on an older server,
 * a missing scope, offline) is "unreachable": the browser's speech is the fallback.
 */
export function probeServerSpeech(environmentId: EnvironmentId, refresh = false): Promise<SpeechStatusView | "unreachable"> {
  const cached = refresh ? undefined : probes.get(environmentId);
  if (cached) return cached;
  const probe = runCommand(t3.voice.status, { environmentId, language: speechLanguage() }).then((result) => (result.ok ? result.value : "unreachable" as const));
  probes.set(environmentId, probe);
  void probe.then((status) => {
    if (probes.get(environmentId) !== probe) return;
    update(environmentId, (state) => ({
      ...state,
      status,
      // A model that needs downloading is what the setup offers (unless a download is running).
      setup: status !== "unreachable" && status.kind === "needs-model" ? (state.setup?.downloading ? state.setup : { model: status.model, downloading: false, error: state.setup?.error ?? null }) : null,
    }));
  });
  return probe;
}

export function declineServerSetup(environmentId: EnvironmentId): void {
  update(environmentId, (state) => ({ ...state, setupDeclined: true }));
}

export function noteCleanupFailed(environmentId: EnvironmentId): void {
  update(environmentId, (state) => ({ ...state, cleanupFailed: true }));
}

const PROGRESS_POLL_MS = 1_000;

/** Downloads the server's model, with progress; resolves true once the server can dictate. */
export async function downloadServerModel(environmentId: EnvironmentId): Promise<boolean> {
  const setup = read(environmentId).setup;
  if (setup === null || setup.downloading) return false;
  const modelId = setup.model.id;
  const progress = (model: SpeechModelView) =>
    update(environmentId, (state) => (state.setup?.model.id === modelId ? { ...state, setup: { ...state.setup, model } } : state));
  update(environmentId, (state) => ({ ...state, setup: state.setup ? { ...state.setup, downloading: true, error: null } : null }));
  let polling = true;
  const poll = async () => {
    while (polling) {
      await new Promise((resolve) => setTimeout(resolve, PROGRESS_POLL_MS));
      if (!polling) return;
      const answer = await runCommand(t3.voice.model, { environmentId, modelId });
      if (polling && answer.ok && answer.value !== null) progress(answer.value);
    }
  };
  void poll();
  const result = await runCommand(t3.voice.downloadModel, { environmentId, modelId });
  polling = false;
  const status = await probeServerSpeech(environmentId, true);
  const ready = result.ok && result.value && status !== "unreachable" && status.kind === "ready";
  update(environmentId, (state) => ({
    ...state,
    setup: ready ? null : state.setup ? { ...state.setup, downloading: false, error: "The download didn't finish. Check the server's connection and try again." } : null,
  }));
  return ready;
}

/** Bytes as "731 MB". */
export function formatModelSize(bytes: number): string {
  return bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
}

export function canCapturePcm(): boolean {
  return typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getUserMedia === "function" && typeof AudioWorkletNode !== "undefined";
}

/**
 * The recorder and transcriber for the server's route: T3's PCM capture, whose recording goes to
 * the server for its text, and whose level feeds the pill's waveform (liveRecording). `locale` is
 * read when a recording is prepared (the status's language).
 */
export function createServerCapture(input: {
  readonly environmentId: () => EnvironmentId | null;
  readonly locale: () => string;
  readonly onDurationLimit: () => void;
  readonly onError: (message: string) => void;
}) {
  return createBrowserPcmCapture(
    {
      // The microphone chosen in Settings › Voice when it is plugged in, else the default (no error).
      getMicrophoneId: () => microphoneToOpen(readVoicePrefs().microphone.id),
      onLevel: liveRecording.setLevel,
      onDurationLimit: input.onDurationLimit,
      onError: input.onError,
    },
    async ({ signal }) => {
      throwIfVoiceTranscriptionAborted(signal);
      const environmentId = input.environmentId();
      if (environmentId === null) throw new VoiceTranscriptionError({ code: "unavailable", message: "Connect to your OpenBots server to dictate." });
      return {
        locale: input.locale(),
        transcribe: async (uri, { signal: transcribing }) => {
          const response = await fetch(uri, { signal: transcribing });
          const pcm = new Uint8Array(await response.arrayBuffer());
          const result = await runCommand(t3.voice.transcribe, { environmentId, pcm, locale: input.locale(), signal: transcribing });
          throwIfVoiceTranscriptionAborted(transcribing);
          if (!result.ok) throw new VoiceTranscriptionError({ code: "transcription-failed", message: "Couldn't turn that into text. Tap the mic to try again." });
          return result.value;
        },
      };
    },
  );
}
