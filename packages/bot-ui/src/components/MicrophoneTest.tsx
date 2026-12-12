// Adapted from T3 Code apps/web/src/components/settings/MicrophoneTest.tsx @ 4a68c84103 (see
// ../../SYNC.md): records ten seconds and plays them back in the browser, the audio never leaving
// this device, with the same phases, capture, level meter, timer and playback as upstream.
// Adapted: props in place of T3's settings store and search (`microphoneId`, `onMicrophoneAccess`,
// `explainError` for the words a failure shows); it hands its Test button and its panel to the
// caller (`children`) instead of drawing its own settings row, so the button sits beside the
// microphone choice; the waveform is bot-ui's (it reads the level instead of taking it).
import { MicIcon, PauseIcon, PlayIcon, RotateCcwIcon, SquareIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { useStableCallback } from "../hooks/useStableCallback";
import { cn } from "../lib/utils";
import workletUrl from "../voice/pcmWorklet.ts?worker&url";
import { requestMicrophone } from "../voice/requestMicrophone";
import { VoiceWaveform } from "../voice/VoiceWaveform";
import { Button } from "./button";

const LOOPBACK_SECONDS = 10;
const formatTime = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

type Capture = {
  stream?: MediaStream;
  recorder?: MediaRecorder;
  context?: AudioContext;
  worklet?: AudioWorkletNode;
  timer?: ReturnType<typeof setTimeout>;
  elapsedTimer?: ReturnType<typeof setInterval>;
  startedAt?: number;
};

export type MicrophoneTestPhase = "idle" | "starting" | "recording" | "ready";

/**
 * Records a few seconds and plays them back in the browser. The audio never leaves this
 * device: no environment, transcriber, or provider is involved, so a silent result points
 * at the microphone rather than at transcription.
 */
export function MicrophoneTest({
  microphoneId,
  onMicrophoneAccess,
  explainError,
  buttonClassName,
  children,
}: {
  readonly microphoneId: string;
  /** Labels and device ids become readable once the browser grants access. */
  readonly onMicrophoneAccess: () => void;
  /** The words for a failure to open the microphone (a blocked site, none plugged in…). */
  readonly explainError: (cause: unknown) => string;
  readonly buttonClassName?: string | undefined;
  readonly children: (parts: { readonly control: ReactNode; readonly panel: ReactNode; readonly phase: MicrophoneTestPhase }) => ReactNode;
}) {
  const [phase, setPhase] = useState<MicrophoneTestPhase>("idle");
  const [recording, setRecording] = useState<{ url: string; duration: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const level = useRef(0);
  const [elapsed, setElapsed] = useState(0);
  const capture = useRef<Capture | null>(null);
  const recordingUrl = useRef<string | null>(null);

  const releaseCapture = useStableCallback(() => {
    const current = capture.current;
    if (!current) return;
    capture.current = null;
    clearTimeout(current.timer);
    clearInterval(current.elapsedTimer);
    current.worklet?.disconnect();
    current.worklet?.port.close();
    if (current.recorder && current.recorder.state !== "inactive") current.recorder.stop();
    current.stream?.getTracks().forEach((track) => track.stop());
    void current.context?.close().catch(() => undefined);
  });
  const discard = () => {
    if (recordingUrl.current) URL.revokeObjectURL(recordingUrl.current);
    recordingUrl.current = null;
    setRecording(null);
    setPhase("idle");
  };
  // Releases the microphone and the recording's object URL on unmount.
  useEffect(
    () => () => {
      releaseCapture();
      if (recordingUrl.current) URL.revokeObjectURL(recordingUrl.current);
    },
    [releaseCapture],
  );

  const start = async () => {
    releaseCapture();
    discard();
    setError(null);
    level.current = 0;
    setElapsed(0);
    setPhase("starting");
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined" || typeof AudioWorkletNode === "undefined") {
      setError("Testing the microphone needs a secure page (https or this computer's own address).");
      setPhase("idle");
      return;
    }
    const current: Capture = {};
    capture.current = current;
    try {
      const stream = await requestMicrophone(microphoneId);
      if (capture.current !== current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      current.stream = stream;
      onMicrophoneAccess();
      const recorder = new MediaRecorder(stream);
      current.recorder = recorder;
      const chunks: Blob[] = [];
      recorder.addEventListener("dataavailable", ({ data }) => {
        if (capture.current === current && data.size) chunks.push(data);
      });
      recorder.addEventListener("stop", () => {
        if (capture.current !== current) return;
        const blob = new Blob(chunks, { type: recorder.mimeType });
        const duration = current.startedAt === undefined ? 0 : (performance.now() - current.startedAt) / 1_000;
        releaseCapture();
        level.current = 0;
        if (!blob.size) {
          setError("No audio was recorded. Try again.");
          setPhase("idle");
          return;
        }
        recordingUrl.current = URL.createObjectURL(blob);
        setRecording({ url: recordingUrl.current, duration });
        setPhase("ready");
      });
      const onRecordingError = () => {
        if (capture.current !== current) return;
        releaseCapture();
        level.current = 0;
        setError("Couldn't record from the microphone. Try again.");
        setPhase("idle");
      };
      recorder.addEventListener("error", onRecordingError);
      for (const track of stream.getAudioTracks()) {
        track.addEventListener(
          "ended",
          () => {
            if (capture.current !== current) return;
            setError("The microphone was unplugged.");
            if (recorder.state !== "inactive") recorder.stop();
          },
          { once: true },
        );
      }
      const context = new AudioContext();
      current.context = context;
      await context.audioWorklet.addModule(workletUrl);
      if (capture.current !== current) return;
      // t3-copy-ok: the worklet processor's registered name, never shown
      const worklet = new AudioWorkletNode(context, "t3-pcm-capture", { channelCount: 1, processorOptions: { meterOnly: true } });
      current.worklet = worklet;
      worklet.port.onmessage = ({ data }: MessageEvent<number | "stopped">) => {
        if (capture.current === current && typeof data === "number") level.current = data;
      };
      worklet.onprocessorerror = onRecordingError;
      context.createMediaStreamSource(stream).connect(worklet);
      worklet.connect(context.destination);
      await context.resume();
      if (capture.current !== current) return;
      const startedAt = performance.now();
      current.startedAt = startedAt;
      current.elapsedTimer = setInterval(() => {
        setElapsed(Math.min(LOOPBACK_SECONDS, Math.floor((performance.now() - startedAt) / 1_000)));
      }, 100);
      recorder.start();
      worklet.port.postMessage("start", []);
      setPhase("recording");
      current.timer = setTimeout(() => {
        if (recorder.state !== "inactive") recorder.stop();
      }, LOOPBACK_SECONDS * 1_000);
    } catch (cause) {
      if (capture.current !== current) return;
      releaseCapture();
      setPhase("idle");
      setError(explainError(cause));
    }
  };
  const cancel = () => {
    releaseCapture();
    discard();
    setError(null);
  };

  const control =
    phase === "recording" || phase === "starting" ? (
      <Button
        aria-label="Stop recording"
        className={buttonClassName}
        data-testid="microphone-test-stop"
        disabled={phase !== "recording"}
        onClick={() => {
          const recorder = capture.current?.recorder;
          if (recorder && recorder.state !== "inactive") recorder.stop();
        }}
        size="sm"
        variant="ghost"
      >
        <SquareIcon />
        Stop
      </Button>
    ) : (
      <Button className={buttonClassName} data-testid="microphone-test" onClick={() => void start()} size="sm" variant="ghost">
        {phase === "ready" ? <RotateCcwIcon /> : <MicIcon />}
        {phase === "ready" ? "Again" : "Test"}
      </Button>
    );
  const inner = error ? (
    <p role="alert" className="min-w-0 flex-1 text-xs text-destructive-foreground" data-testid="microphone-test-error">
      {error}
    </p>
  ) : phase === "starting" ? (
    <span role="status" className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
      Opening the microphone…
    </span>
  ) : phase === "recording" ? (
    <>
      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-destructive" />
      <div className="flex h-6 w-24 min-w-0 text-foreground">
        <VoiceWaveform className="h-full w-full" readLevel={() => level.current} />
      </div>
      <span className="ms-auto shrink-0 text-xs tabular-nums text-muted-foreground" aria-label="Recording time">
        {formatTime(elapsed)} / {formatTime(LOOPBACK_SECONDS)}
      </span>
    </>
  ) : phase === "ready" && recording ? (
    <MicrophonePlayback key={recording.url} src={recording.url} duration={recording.duration} />
  ) : null;
  const panel = inner ? (
    <div className={cn("flex min-h-10 items-center gap-3 rounded-lg border border-border/60 bg-muted/30 py-1 pe-1", phase === "ready" && !error ? "ps-1" : "ps-3")} data-testid="microphone-test-panel">
      {inner}
      <Button size="icon-sm" variant="ghost-muted" aria-label={phase === "ready" ? "Discard recording" : "Cancel microphone test"} onClick={cancel}>
        <XIcon />
      </Button>
    </div>
  ) : null;

  return children({ control, panel, phase });
}

function MicrophonePlayback({ src, duration }: { src: string; duration: number }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [failed, setFailed] = useState(false);
  const progress = duration > 0 ? Math.min(position / duration, 1) * 100 : 0;

  const togglePlayback = async () => {
    const player = audio.current;
    if (!player) return;
    if (!player.paused) {
      player.pause();
      return;
    }
    setFailed(false);
    if (player.ended) player.currentTime = 0;
    try {
      await player.play();
    } catch {
      setFailed(true);
    }
  };

  return (
    <>
      <audio
        ref={audio}
        src={src}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onTimeUpdate={() => setPosition(audio.current?.currentTime ?? 0)}
        onError={() => setFailed(true)}
      />
      <Button size="icon-sm-pill" variant="outline" aria-label={playing ? "Pause recording" : "Play recording"} onClick={() => void togglePlayback()}>
        {playing ? <PauseIcon /> : <PlayIcon />}
      </Button>
      {failed ? (
        <p role="alert" className="min-w-0 flex-1 text-xs text-destructive-foreground">
          Couldn't play this recording. Try recording again.
        </p>
      ) : (
        <input
          type="range"
          aria-label="Recording playback position"
          min={0}
          max={duration}
          step={0.01}
          value={Math.min(position, duration)}
          style={{ background: `linear-gradient(to right, var(--primary) ${progress}%, var(--muted) ${progress}%)` }}
          disabled={duration <= 0}
          onChange={(event) => {
            const next = Number(event.target.value);
            if (audio.current) audio.current.currentTime = next;
            setPosition(next);
          }}
          className="h-1 min-w-0 flex-1 cursor-pointer appearance-none rounded-full bg-muted accent-primary focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring [&::-webkit-slider-thumb]:size-2.5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-primary [&::-moz-range-thumb]:size-2.5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-primary"
        />
      )}
      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
        {formatTime(position)} / {formatTime(duration)}
      </span>
    </>
  );
}
