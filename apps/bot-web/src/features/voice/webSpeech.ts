/**
 * The browser's speech recognition (`SpeechRecognition`, `webkitSpeechRecognition`) as T3's
 * `VoiceRecorder` + `VoiceTranscriber` (client-runtime voice-input), so T3's controller runs
 * dictation unchanged: `record()` starts listening, `stop()` resolves once recognition has ended,
 * and `transcribe(uri)` returns the final results heard under that token (`voice:<n>`; there is no
 * audio file). On-device where the browser offers it (Chrome's `processLocally`), else the
 * browser's cloud service, whose vendor the consent sheet names. No SpeechRecognition (Firefox):
 * no mic at all.
 *
 * A leaf: it imports bot-kit and the adapter only (features/voice/importGuard.test.ts).
 */
import { cloudVendorOf, type ConsentKind, type SpeechRoute } from "@open-bots/bot-kit/voice";
import { throwIfVoiceTranscriptionAborted, type VoiceRecorder, type VoiceRecorderStatus, type VoiceTranscriber } from "@open-bots/t3-adapter/voice";

import { readVoicePrefs } from "./voicePrefs";

/** What a recognition result event carries (the parts read here). */
export interface RecognitionResultEventLike {
  readonly resultIndex: number;
  readonly results: ArrayLike<{ readonly isFinal: boolean; readonly 0?: { readonly transcript: string } | undefined; readonly length: number }>;
}

/** The instance surface used here (Chrome, Safari and the fakes in tests share it). */
export interface RecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives?: number;
  processLocally?: boolean;
  onresult: ((event: RecognitionResultEventLike) => void) | null;
  onerror: ((event: { readonly error: string; readonly message?: string }) => void) | null;
  onend: (() => void) | null;
  /** Chrome listens to a given microphone's track; a browser without it ignores the argument. */
  start(track?: MediaStreamTrack): void;
  stop(): void;
  abort(): void;
}

type LanguageOptions = { readonly langs: ReadonlyArray<string>; readonly processLocally: boolean };

export interface RecognitionConstructor {
  new (): RecognitionLike;
  readonly prototype?: object;
  /** Chrome: whether on-device recognition is ready for these languages. */
  available?(options: LanguageOptions): Promise<string>;
  /** Chrome: downloads the on-device speech pack (after a tap). */
  install?(options: LanguageOptions): Promise<boolean>;
}

/** Where this page's globals come from (a test passes its own). */
export type SpeechScope = {
  readonly SpeechRecognition?: unknown;
  readonly webkitSpeechRecognition?: unknown;
  readonly navigator?: { readonly userAgent?: string; readonly vendor?: string; readonly language?: string; readonly permissions?: { query(input: { name: string }): Promise<{ state: string }> } } | undefined;
};

const globalScope = (): SpeechScope => globalThis as unknown as SpeechScope;

export function recognitionConstructor(scope: SpeechScope = globalScope()): RecognitionConstructor | null {
  const ctor = scope.SpeechRecognition ?? scope.webkitSpeechRecognition;
  return typeof ctor === "function" ? (ctor as RecognitionConstructor) : null;
}

/** The mic shows only where the browser can listen at all. */
export function dictationSupported(scope: SpeechScope = globalScope()): boolean {
  return recognitionConstructor(scope) !== null;
}

/** The language dictated in: the one chosen in Settings › Voice, else ("auto") the browser's own. */
export function dictationLanguage(scope: SpeechScope = globalScope(), chosen: string = readVoicePrefs().language): string {
  if (chosen !== "auto") return chosen;
  return scope.navigator?.language || "en-US";
}

/**
 * How dictation runs here: on this device (no consent), on this device after a one-time speech
 * pack download (consent "pack-google"), or through the browser's cloud (consent "cloud-<vendor>").
 */
export interface SpeechPlan {
  readonly route: SpeechRoute;
  /** Ask recognition to stay on this device (`processLocally`). */
  readonly local: boolean;
  /** Asked once per device before the first use; null: none needed. */
  readonly consent: ConsentKind | null;
  /** Download the speech pack (`SpeechRecognition.install`) before listening. */
  readonly install: boolean;
}

/** On this device, with a pack to download first, through the cloud, or null: no recognition here. */
export async function speechAvailability(lang: string, scope: SpeechScope = globalScope()): Promise<SpeechPlan | null> {
  const ctor = recognitionConstructor(scope);
  if (ctor === null) return null;
  if (typeof ctor.available === "function") {
    try {
      const answer = await ctor.available({ langs: [lang], processLocally: true });
      if (answer === "available") return { route: "on-device", local: true, consent: null, install: false };
      if ((answer === "downloadable" || answer === "downloading") && typeof ctor.install === "function") return { route: "on-device", local: true, consent: "pack-google", install: true };
    } catch {
      // A browser that can't tell: its cloud, with consent.
    }
  }
  const vendor = cloudVendorOf(scope.navigator?.userAgent ?? "", scope.navigator?.vendor ?? "");
  return { route: vendor, local: false, consent: vendor === "apple" ? "cloud-apple" : "cloud-google", install: false };
}

/** Downloads the on-device speech pack (call it from the tap that allowed it). */
export async function installSpeechPack(lang: string, scope: SpeechScope = globalScope()): Promise<boolean> {
  const ctor = recognitionConstructor(scope);
  if (ctor === null || typeof ctor.install !== "function") return false;
  try {
    return (await ctor.install({ langs: [lang], processLocally: true })) === true;
  } catch {
    return false;
  }
}

/** The microphone permission without opening the mic: denied only when the browser says so. */
export async function microphonePermission(scope: SpeechScope = globalScope()): Promise<{ readonly granted: boolean; readonly canAskAgain: boolean }> {
  try {
    const status = await scope.navigator?.permissions?.query({ name: "microphone" });
    if (status?.state === "denied") return { granted: false, canAskAgain: false };
  } catch {
    // Not queryable (Firefox, older Safari): recognition asks when it starts.
  }
  return { granted: true, canAskAgain: true };
}

function errorMessage(code: string): string | null {
  switch (code) {
    case "no-speech":
    case "aborted":
      return null;
    case "not-allowed":
    case "service-not-allowed":
      return "Microphone access is blocked for this site. Allow it in the browser's site settings.";
    case "audio-capture":
      return "No microphone was found.";
    case "network":
      return "Couldn't reach the speech service. Check the connection and try again.";
    case "language-not-supported":
      return "Dictation isn't available for this language here.";
    default:
      return "Dictation stopped.";
  }
}

let nextToken = 0;

/** How long `stop()` waits for recognition's `end` before going on. */
const STOP_GRACE_MS = 2500;

/**
 * One binding per composer: the recorder and transcriber T3's controller drives, and the browser's
 * recognition behind them. `configure` picks the language and on-device mode before a start.
 */
export class WebSpeechBinding {
  private readonly scope: SpeechScope;
  private readonly onStatus: (status: VoiceRecorderStatus) => void;
  private lang: string;
  private local = false;
  /** The chosen microphone's stream (Settings › Voice), or null: the browser's default. */
  private microphone: MediaStream | null = null;
  private recognition: RecognitionLike | null = null;
  private readonly heard = new Map<string, Array<string>>();
  private ended: Promise<void> | null = null;
  private stopping = false;
  private failure: string | null = null;
  private limit: ReturnType<typeof setTimeout> | null = null;

  readonly recorder: VoiceRecorder;
  readonly transcriber: VoiceTranscriber;

  constructor(options: { readonly onStatus: (status: VoiceRecorderStatus) => void; readonly scope?: SpeechScope; readonly lang?: string }) {
    this.scope = options.scope ?? globalScope();
    this.onStatus = options.onStatus;
    this.lang = options.lang ?? dictationLanguage(this.scope);
    const binding = this;
    let uri: string | null = null;
    this.recorder = {
      get uri() {
        return uri;
      },
      async prepareToRecordAsync() {
        uri = `voice:${++nextToken}`;
        binding.prepare(uri);
      },
      record(options) {
        if (uri !== null) binding.listen(uri, options?.forDuration ?? null);
      },
      stop: () => binding.stop(),
    };
    this.transcriber = {
      prepare: async ({ signal }) => {
        throwIfVoiceTranscriptionAborted(signal);
        const locale = this.lang;
        return {
          locale,
          transcribe: async (token, { signal: transcribing }) => {
            throwIfVoiceTranscriptionAborted(transcribing);
            return (this.heard.get(token) ?? []).join(" ").replace(/\s+/gu, " ").trim();
          },
        };
      },
    };
  }

  /** `microphone`: listen to this stream's track (the chosen input); the binding stops it when done. */
  configure(options: { readonly lang: string; readonly local: boolean; readonly microphone?: MediaStream | null }): void {
    this.lang = options.lang;
    this.local = options.local;
    this.dropMicrophone();
    this.microphone = options.microphone ?? null;
  }

  private dropMicrophone(): void {
    this.microphone?.getTracks().forEach((track) => track.stop());
    this.microphone = null;
  }

  /** Forgets what was heard under a token (the controller's deleteRecording). */
  forget(token: string): void {
    this.heard.delete(token);
  }

  /** Ends any listening at once (unmount). */
  release(): void {
    this.clearLimit();
    this.dropMicrophone();
    const recognition = this.recognition;
    this.recognition = null;
    if (recognition) {
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      try {
        recognition.abort();
      } catch {}
    }
    this.heard.clear();
  }

  private prepare(token: string): void {
    const ctor = recognitionConstructor(this.scope);
    if (ctor === null) throw new Error("No speech recognition here.");
    const recognition = new ctor();
    recognition.lang = this.lang;
    recognition.continuous = true;
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    // On-device where offered: the instance (or its prototype) has the switch.
    if (this.local && ("processLocally" in recognition || (ctor.prototype !== undefined && "processLocally" in ctor.prototype))) recognition.processLocally = true;
    this.recognition = recognition;
    this.heard.set(token, []);
  }

  /** `forDuration`: stop by itself after this many seconds (T3's cap), or null: run until stopped. */
  private listen(token: string, forDuration: number | null): void {
    const recognition = this.recognition;
    if (recognition === null) return;
    this.stopping = false;
    this.failure = null;
    let resolveEnded: () => void = () => undefined;
    this.ended = new Promise<void>((resolve) => {
      resolveEnded = resolve;
    });
    recognition.onresult = (event) => {
      const parts = this.heard.get(token);
      if (!parts) return;
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        const transcript = result?.isFinal ? result[0]?.transcript : undefined;
        if (transcript) parts.push(transcript.trim());
      }
    };
    recognition.onerror = (event) => {
      this.failure = errorMessage(event.error) ?? this.failure;
    };
    recognition.onend = () => {
      this.clearLimit();
      this.dropMicrophone();
      resolveEnded();
      if (this.recognition === recognition) this.recognition = null;
      if (this.stopping) return;
      // Ended by itself (silence, the time limit, an error): finish with what was heard, or say why.
      this.onStatus(
        this.failure !== null
          ? { isFinished: false, hasError: true, error: this.failure, url: token }
          : { isFinished: true, hasError: false, error: null, url: token },
      );
    };
    if (forDuration !== null)
      this.limit = setTimeout(() => {
        try {
          recognition.stop();
        } catch {}
      }, forDuration * 1000);
    const track = this.microphone?.getAudioTracks()[0];
    if (track) recognition.start(track);
    else recognition.start();
  }

  private async stop(): Promise<void> {
    this.stopping = true;
    this.clearLimit();
    const recognition = this.recognition;
    const ended = this.ended;
    if (recognition === null || ended === null) return;
    try {
      recognition.stop();
    } catch {}
    let timer: ReturnType<typeof setTimeout> | null = null;
    await Promise.race([ended, new Promise<void>((resolve) => (timer = setTimeout(resolve, STOP_GRACE_MS)))]);
    if (timer !== null) clearTimeout(timer);
  }

  private clearLimit(): void {
    if (this.limit !== null) clearTimeout(this.limit);
    this.limit = null;
  }
}
