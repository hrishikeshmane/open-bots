/**
 * A Bot's computer fed by the launcher (docs/hld/computer-use.md "bot-web"): the same stream shapes
 * the Computer page used for T3's server browser (ComputerStreamEvents / ComputerStreamClient /
 * ComputerStreamControl), over the control API's plain HTTP routes, so they pass the phone gate
 * like every /v1 path:
 *
 *   connectLauncherStream(client, bot, handlers)  a frame long-poll loop (stops when stopped and
 *                                                 while the tab is hidden), input POSTs in order
 *                                                 (pointer moves coalesced), Take over / Give back
 *   useLauncherComputer(bot, { fast })            GET …/computer, every 2 s while the page is open
 *                                                 (`fast`), every 15 s otherwise, paused while hidden
 *
 * Nothing here fakes a screen: no frame, nothing painted.
 */
import type { ComputerController, ComputerInfo, ControlClient } from "@open-bots/bot-kit/control";
import type { ComputerStreamClient, ComputerStreamControl, ComputerStreamEvents, ComputerStreamInput } from "@open-bots/t3-adapter";
import { useCallback, useEffect, useRef, useState } from "react";

import { launcherControlClient, useLauncherControl } from "./control";

/** What the loop needs of the control client. */
export type ComputerControl = { readonly computer: Pick<ControlClient["computer"], "frame" | "input"> };

/** Whether the page can be seen, and a way to hear it change (the browser's by default). */
export interface Visibility {
  readonly visible: () => boolean;
  readonly subscribe: (listener: () => void) => () => void;
}

const browserVisibility: Visibility = {
  visible: () => typeof document === "undefined" || document.visibilityState !== "hidden",
  subscribe: (listener) => {
    if (typeof document === "undefined") return () => {};
    document.addEventListener("visibilitychange", listener);
    return () => document.removeEventListener("visibilitychange", listener);
  },
};

export interface LauncherStreamOptions {
  /** This credential may take over (the `computer` scope): the control's `canOperate`. */
  readonly canOperate: boolean;
  readonly visibility?: Visibility;
  /** Waits (tests pass a fast one). */
  readonly sleep?: (ms: number) => Promise<void>;
  /** How long to wait after each frame before asking for the next (ms; the panel's screen: 500, at most 2 a second). Read per frame. */
  readonly frameInterval?: () => number;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/** After a refusal (off, not running, signed out): try again this much later. */
export const FRAME_RETRY_MS = { refused: 2_000, unauthorized: 10_000, unreachableMax: 10_000 } as const;

/** The next wait after `failures` unreachable answers in a row: 1 s, 2 s, 4 s … up to 10 s. */
export function unreachableDelay(failures: number): number {
  return Math.min(FRAME_RETRY_MS.unreachableMax, 1_000 * 2 ** Math.max(0, failures - 1));
}

/** Inputs waiting to go, with consecutive pointer moves folded into the last one (order kept otherwise). */
export function enqueueInput(queue: Array<ComputerStreamInput>, input: ComputerStreamInput): void {
  const last = queue.at(-1);
  if (last?.type === "mouse" && last.action === "move" && input.type === "mouse" && input.action === "move") queue[queue.length - 1] = input;
  else queue.push(input);
}

const isControlInput = (input: ComputerStreamInput) => input.type === "takeControl" || input.type === "releaseControl";

/**
 * Streams a Bot's browser from the launcher. Frames come one long-poll at a time (`after` = the last
 * frame's number), so only the latest frame is ever fetched; nothing is fetched while the tab is
 * hidden. `send` drops pointer and key input unless you hold control (false), like T3's client.
 */
export function connectLauncherStream(client: ComputerControl, botId: string, handlers: ComputerStreamEvents, options: LauncherStreamOptions): ComputerStreamClient {
  const visibility = options.visibility ?? browserVisibility;
  const sleep = options.sleep ?? defaultSleep;
  let stopped = false;
  let inFlight: AbortController | null = null;
  let wake: (() => void) | null = null;
  let connected = false;
  let controller: ComputerController | null = null;
  let generation = 0;
  let viewport: { width: number; height: number } | null = null;
  const queue: Array<ComputerStreamInput> = [];
  let sending = false;

  const setConnected = (next: boolean) => {
    if (next === connected) return;
    connected = next;
    handlers.onConnectedChange(next);
  };
  const setController = (next: ComputerController) => {
    if (next === controller) return;
    controller = next;
    generation += 1;
    const control: ComputerStreamControl = { canOperate: options.canOperate, controller: next, generation, dialog: null };
    handlers.onControl?.(control);
  };
  const unsubscribe = visibility.subscribe(() => {
    if (!visibility.visible()) inFlight?.abort();
    wake?.();
  });
  const untilVisible = () =>
    new Promise<void>((resolve) => {
      if (stopped || visibility.visible()) return resolve();
      wake = () => {
        if (stopped || visibility.visible()) {
          wake = null;
          resolve();
        }
      };
    });

  async function loop() {
    let after = -1;
    let failures = 0;
    while (!stopped) {
      if (!visibility.visible()) {
        setConnected(false);
        await untilVisible();
        continue;
      }
      inFlight = new AbortController();
      const result = await client.computer.frame(botId, after, { signal: inFlight.signal });
      inFlight = null;
      if (stopped) break;
      if (result.ok) {
        failures = 0;
        setConnected(true);
        const frame = result.value;
        if (frame === null) continue;
        after = frame.seq;
        setController(frame.controller);
        if (viewport?.width !== frame.width || viewport.height !== frame.height) {
          viewport = { width: frame.width, height: frame.height };
          handlers.onViewport(viewport);
        }
        handlers.onFrame(frame.jpeg.buffer.slice(frame.jpeg.byteOffset, frame.jpeg.byteOffset + frame.jpeg.byteLength) as ArrayBuffer);
        const wait = options.frameInterval?.() ?? 0;
        if (wait > 0) await sleep(wait);
        continue;
      }
      setConnected(false);
      if (!visibility.visible()) continue;
      if (result.status === 401) {
        handlers.onUnauthorized();
        await sleep(FRAME_RETRY_MS.unauthorized);
      } else if (result.status === 0) {
        failures += 1;
        await sleep(unreachableDelay(failures));
      } else {
        // 409 (off, or no browser open), 403, 503: the status poll says why; look again later.
        await sleep(FRAME_RETRY_MS.refused);
      }
    }
  }

  async function drain() {
    if (sending) return;
    sending = true;
    try {
      while (!stopped && queue.length > 0) {
        const input = queue.shift()!;
        const result = await client.computer.input(botId, input);
        if (result.ok) setController(result.value.controller);
        // Not in control any more (the Bot took it back, the browser closed): what waits is dropped.
        else if (result.status === 409) queue.length = 0;
      }
    } finally {
      sending = false;
    }
  }

  void loop();
  return {
    send: (input) => {
      if (stopped) return false;
      if (!isControlInput(input) && (controller !== "you" || !options.canOperate)) return false;
      if (isControlInput(input) && !options.canOperate) return false;
      enqueueInput(queue, input);
      void drain();
      return true;
    },
    stop: () => {
      stopped = true;
      inFlight?.abort();
      wake?.();
      unsubscribe();
      queue.length = 0;
    },
  };
}

export type LauncherComputerState =
  | { readonly status: "loading" }
  /** This browser has no launcher token for the server (or the server isn't known yet). */
  | { readonly status: "no-launcher" }
  /** The launcher has no computer (an older launcher, a sidecar): 404 or 503. */
  | { readonly status: "unavailable" }
  | { readonly status: "ready"; readonly info: ComputerInfo }
  | { readonly status: "error"; readonly error: string; readonly info: ComputerInfo | null };

/** How often the status is asked: while the Computer page is open, and otherwise. */
export const STATUS_POLL_MS = { fast: 2_000, slow: 15_000 } as const;

/**
 * A Bot's computer status from its launcher, polled (2 s while `fast`, 15 s otherwise; nothing
 * while the tab is hidden). `refresh()` asks now; `apply(info)` takes an answer a write returned.
 */
export function useLauncherComputer(botId: string | null, options: { readonly fast: boolean }): LauncherComputerState & { readonly refresh: () => void; readonly apply: (info: ComputerInfo) => void } {
  const control = useLauncherControl();
  const [state, setState] = useState<LauncherComputerState>({ status: "loading" });
  const tick = useRef<() => void>(() => {});
  useEffect(() => {
    const client = launcherControlClient(control);
    if (client === null || botId === null) {
      setState({ status: "no-launcher" });
      return;
    }
    let live = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const ask = async () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      if (browserVisibility.visible()) {
        const result = await client.computer.status(botId);
        if (!live) return;
        if (result.ok) setState({ status: "ready", info: result.value });
        else if (result.status === 503 || result.status === 404) setState({ status: "unavailable" });
        else setState((current) => ({ status: "error", error: result.error, info: current.status === "ready" || current.status === "error" ? current.info : null }));
      }
      if (live) timer = setTimeout(() => void ask(), options.fast ? STATUS_POLL_MS.fast : STATUS_POLL_MS.slow);
    };
    tick.current = () => void ask();
    void ask();
    const unsubscribe = browserVisibility.subscribe(() => {
      if (browserVisibility.visible()) void ask();
    });
    return () => {
      live = false;
      if (timer !== null) clearTimeout(timer);
      unsubscribe();
    };
  }, [control, botId, options.fast]);
  const refresh = useCallback(() => tick.current(), []);
  const apply = useCallback((info: ComputerInfo) => setState({ status: "ready", info }), []);
  return { ...state, refresh, apply };
}

/**
 * The host's newest pending ask's summary for a Bot (`pending.at(-1).summary`), while `active` (a
 * computer confirm card waits whose call carries none: Codex drops it). Asked every 3 s meanwhile.
 */
export function useComputerPendingSummary(botId: string | null, active: boolean): string | null {
  const control = useLauncherControl();
  const [summary, setSummary] = useState<string | null>(null);
  useEffect(() => {
    const client = launcherControlClient(control);
    if (!active || client === null || botId === null) {
      setSummary(null);
      return;
    }
    let live = true;
    const ask = async () => {
      const result = await client.computer.status(botId);
      if (live && result.ok) setSummary(result.value.pending.at(-1)?.summary ?? null);
    };
    void ask();
    const timer = setInterval(() => void ask(), 3_000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [control, botId, active]);
  return summary;
}

/**
 * When the Bot's computer was turned off, for one ask: null at once (a new failure never reads "off"
 * on an earlier answer), then `offSince` only when the launcher says it is off now; on now, or no
 * answer, stays null (review S2: a stale `offSince` after Off → On marked a real failure "off").
 */
export async function askComputerOffSince(client: Pick<ControlClient, "computer">, botId: string, set: (offSince: string | null) => void, live: () => boolean = () => true): Promise<void> {
  set(null);
  const result = await client.computer.status(botId);
  if (!live()) return;
  set(result.ok && !result.value.enabled ? result.value.offSince : null);
}

/**
 * When the Bot's computer was turned off (`askComputerOffSince`), asked while the chat has failed
 * browser calls (`failedCalls`, their count: each new one asks again), so such a call reads "Tried
 * to use its computer, which is off" (bot-kit computerCallWhileOff).
 */
export function useComputerOffSince(botId: string | null, failedCalls: number): string | null {
  const control = useLauncherControl();
  const [offSince, setOffSince] = useState<string | null>(null);
  useEffect(() => {
    const client = launcherControlClient(control);
    if (failedCalls === 0 || client === null || botId === null) {
      setOffSince(null);
      return;
    }
    let live = true;
    void askComputerOffSince(client, botId, setOffSince, () => live).catch(() => {
      if (live) setOffSince(null);
    });
    return () => {
      live = false;
    };
  }, [control, botId, failedCalls]);
  return offSince;
}
