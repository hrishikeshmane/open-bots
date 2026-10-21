/**
 * "Stop all voice now": the route changed or the tab went away (VoiceStopper, mounted once by the
 * voice feature). Dictation cancels and reading aloud stops; nothing is sent or kept half-done.
 */
const listeners = new Set<() => void>();

export function onVoiceStop(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function stopAllVoice(): void {
  for (const listener of [...listeners]) listener();
}
