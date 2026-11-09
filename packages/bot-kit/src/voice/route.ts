/**
 * Where a dictation goes. The OpenBots server turns speech into text (T3's `/api/voice/*`): the
 * browser records 16 kHz PCM (any browser with getUserMedia and AudioWorklet, phones included) and
 * posts it there. The browser's own speech recognition (Web Speech, which sends audio to Google or
 * Apple) is only the fallback for when the server can't: it has no speech support, it can't be
 * reached, or it still needs its model and the person said "Not now" to setting it up.
 */

/** What the server says about speech (the adapter's SpeechStatusView; bot-kit doesn't import it). */
export type ServerSpeechLike =
  | { readonly kind: "ready"; readonly locale: string }
  | { readonly kind: "needs-model" }
  | { readonly kind: "unavailable"; readonly reason: string };

export interface DictationRouteInput {
  /** The server's answer, "unreachable" when it couldn't be asked (no server, an old one, offline). */
  readonly server: ServerSpeechLike | "unreachable";
  /** This browser can record PCM (getUserMedia and AudioWorklet). */
  readonly canCapture: boolean;
  /** This browser has speech recognition of its own. */
  readonly browserSpeech: boolean;
  /** The person put off downloading the server's model this session. */
  readonly setupDeclined: boolean;
}

export type DictationRoute =
  | { readonly kind: "server"; readonly locale: string }
  /** Offer the server's one-time model download first. */
  | { readonly kind: "setup" }
  | { readonly kind: "browser" }
  | { readonly kind: "none"; readonly reason: string };

const NO_RECORDING = "This browser can't record audio.";

export function resolveDictationRoute(input: DictationRouteInput): DictationRoute {
  const { server } = input;
  if (input.canCapture && server !== "unreachable") {
    if (server.kind === "ready") return { kind: "server", locale: server.locale };
    if (server.kind === "needs-model" && !(input.setupDeclined && input.browserSpeech)) return { kind: "setup" };
  }
  if (input.browserSpeech) return { kind: "browser" };
  if (server !== "unreachable" && server.kind === "unavailable") return { kind: "none", reason: server.reason };
  return { kind: "none", reason: input.canCapture ? "Dictation needs a connection to your OpenBots server." : NO_RECORDING };
}

/**
 * Whether the composer shows the mic before the server has answered: a browser that records can
 * always reach the server's route or its setup, and one with speech recognition has the fallback.
 * Once the server answered, the mic shows unless no route is left.
 */
export function dictationOffered(input: Omit<DictationRouteInput, "server"> & { readonly server: DictationRouteInput["server"] | "unknown" }): boolean {
  if (input.server === "unknown") return input.canCapture || input.browserSpeech;
  return resolveDictationRoute({ ...input, server: input.server }).kind !== "none";
}
