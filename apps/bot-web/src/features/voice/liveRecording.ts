/**
 * The dictation in progress, app-wide: T3's controller allows one recording at a time (its active
 * session), so there is at most one. The dictation pill reads it without re-rendering the
 * composer: the waveform pulls the microphone level every frame, the clock reads `startedAt`.
 *
 * `metered`: the level is real (the server's route records PCM; the browser's speech recognition
 * hands over no audio, so that pill shows the listening dot instead of a waveform).
 * `byKeyboard`: started with the shortcut, so the pill appears without its entrance (Emil: never
 * animate a keyboard action). `startedAt`: when the microphone opened, null while it starts.
 */
export interface LiveDictation {
  readonly metered: boolean;
  readonly byKeyboard: boolean;
  readonly startedAt: number | null;
}

let level = 0;
let live: LiveDictation | null = null;

export const liveRecording = {
  level: (): number => level,
  current: (): LiveDictation | null => live,
  setLevel(next: number): void {
    level = next;
  },
  start(dictation: { readonly metered: boolean; readonly byKeyboard: boolean }): void {
    live = { ...dictation, startedAt: null };
    level = 0;
  },
  recording(at: number): void {
    if (live !== null && live.startedAt === null) live = { ...live, startedAt: at };
  },
  end(): void {
    live = null;
    level = 0;
  },
};
