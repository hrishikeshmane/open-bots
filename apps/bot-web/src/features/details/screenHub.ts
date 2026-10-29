/**
 * One frame stream per Bot (shell design §5), shared by the Computer page and the panel's Screen:
 * the first subscriber opens the launcher's long-poll loop (connection/launcherComputer
 * `connectLauncherStream`), the last one leaving stops it. Each subscriber says how many frames a
 * second it wants (`fps`, unset: all of them); the loop waits between frames for the fastest one,
 * so the panel alone asks for at most 2 a second, and each subscriber is handed at most its own
 * rate. The newest frame stays in memory per Bot (this tab only), so a paused or idle screen shows
 * the last thing it painted, and a phone shows that last frame without ever streaming.
 */
import type { ComputerStreamClient, ComputerStreamControl } from "@open-bots/t3-adapter";

import type { ComputerControl, LauncherStreamOptions } from "../../connection/launcherComputer";

export interface ScreenSubscriber {
  readonly onFrame: (jpeg: ArrayBuffer) => void;
  readonly onViewport?: (viewport: { readonly width: number; readonly height: number }) => void;
  readonly onControl?: (control: ComputerStreamControl) => void;
  readonly onConnectedChange?: (connected: boolean) => void;
  /** At most this many frames a second (the panel: 2); unset, every frame. */
  readonly fps?: number;
}

export type ScreenConnect = (
  client: ComputerControl,
  botId: string,
  handlers: { onFrame: (jpeg: ArrayBuffer) => void; onViewport: (viewport: { width: number; height: number }) => void; onControl: (control: ComputerStreamControl) => void; onConnectedChange: (connected: boolean) => void; onUnauthorized: () => void },
  options: LauncherStreamOptions,
) => ComputerStreamClient;

interface Entry {
  readonly subscribers: Map<ScreenSubscriber, { last: number }>;
  readonly stream: ComputerStreamClient;
  connected: boolean;
  viewport: { readonly width: number; readonly height: number } | null;
  control: ComputerStreamControl | null;
}

/** A screen hub over `connect` (tests pass a fake one), with its own clock. */
export function createScreenHub(connect: ScreenConnect, now: () => number = () => performance.now()) {
  const entries = new Map<string, Entry>();
  const lastFrames = new Map<string, ArrayBuffer>();
  const interval = (entry: Entry) => {
    const rates = [...entry.subscribers.keys()].map((subscriber) => subscriber.fps);
    // Someone wants every frame: no wait. Else the fastest asked-for rate.
    if (rates.some((fps) => fps === undefined || fps <= 0)) return 0;
    return Math.round(1000 / Math.max(...(rates as Array<number>)));
  };
  return {
    /**
     * Subscribes to a Bot's screen; returns the unsubscribe and the stream (Take over, input: the
     * Computer page's). A second subscriber shares the first one's stream; it gets the current
     * viewport, control and connection at once.
     */
    subscribe(client: ComputerControl, botId: string, canOperate: boolean, subscriber: ScreenSubscriber): { readonly stream: ComputerStreamClient; readonly unsubscribe: () => void } {
      // One browser holds one credential: the page and the panel ask with the same `canOperate`.
      let entry = entries.get(botId);
      if (entry === undefined) {
        const subscribers = new Map<ScreenSubscriber, { last: number }>();
        const created: Entry = {
          subscribers,
          connected: false,
          viewport: null,
          control: null,
          stream: connect(
            client,
            botId,
            {
              onFrame: (jpeg) => {
                lastFrames.set(botId, jpeg);
                const at = now();
                for (const [each, state] of subscribers) {
                  // Its own rate: a frame inside its interval waits for the next one.
                  if (each.fps !== undefined && each.fps > 0 && at - state.last < 1000 / each.fps - 5) continue;
                  state.last = at;
                  each.onFrame(jpeg.slice(0));
                }
              },
              onViewport: (viewport) => {
                created.viewport = viewport;
                for (const each of subscribers.keys()) each.onViewport?.(viewport);
              },
              onControl: (control) => {
                created.control = control;
                for (const each of subscribers.keys()) each.onControl?.(control);
              },
              onConnectedChange: (connected) => {
                created.connected = connected;
                for (const each of subscribers.keys()) each.onConnectedChange?.(connected);
              },
              onUnauthorized: () => undefined,
            },
            { canOperate, frameInterval: () => interval(created) },
          ),
        };
        entry = created;
        entries.set(botId, created);
      }
      const shared = entry;
      shared.subscribers.set(subscriber, { last: -Infinity });
      if (shared.viewport) subscriber.onViewport?.(shared.viewport);
      if (shared.control) subscriber.onControl?.(shared.control);
      if (shared.connected) subscriber.onConnectedChange?.(true);
      return {
        stream: shared.stream,
        unsubscribe: () => {
          if (!shared.subscribers.delete(subscriber)) return;
          if (shared.subscribers.size > 0 || entries.get(botId) !== shared) return;
          shared.stream.stop();
          entries.delete(botId);
        },
      };
    },
    /** The newest frame this tab saw of a Bot's screen (a copy), or null. */
    lastFrame(botId: string): ArrayBuffer | null {
      return lastFrames.get(botId)?.slice(0) ?? null;
    },
    /** Remembers a frame fetched once (a phone's still). */
    remember(botId: string, jpeg: ArrayBuffer): void {
      lastFrames.set(botId, jpeg);
    },
    /** Tests: is a stream open for the Bot, and for how many. */
    streaming(botId: string): number {
      return entries.get(botId)?.subscribers.size ?? 0;
    },
  };
}

export type ScreenHub = ReturnType<typeof createScreenHub>;

