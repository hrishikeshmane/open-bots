/**
 * A Bot's computer fed by the launcher (docs/hld/computer-use.md "bot-web"): the same stream shapes
 * the Computer page used for T3's server browser (ComputerStreamEvents / ComputerStreamClient /
 * ComputerStreamControl), over the control API's plain HTTP routes, so they pass the phone gate
 * like every /v1 path:
 *
 *   connectLauncherStream(client, bot, handlers)  a frame long-poll loop (stops when stopped and
 *                                                 while the tab is hidden), input POSTs in order
 *                                                 (pointer moves coalesced), Take over / Give back
 *   useLauncherComputer(bot)                      GET …/computer as a topic of the launcher's stream
 *
 * Nothing here fakes a screen: no frame, nothing painted.
 */
import type { ComputerController, ComputerInfo, ControlClient } from "@open-bots/bot-kit/control";
import type { ComputerStreamClient, ComputerStreamControl, ComputerStreamEvents, ComputerStreamInput } from "@open-bots/t3-adapter";
import { useCallback } from "react";

import { useLauncherControl } from "./control";
import { applyTopic, refreshTopic, useLauncherTopic, type Resource } from "./launcherEvents";
import type { PlaceState } from "./launcherPlaces";
import { computerTopic } from "./launcherTopics";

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
  /** Asks for a place to hold a connection open (launcherPlaces.ts); unset: it has one. */
  readonly place?: (onState: (state: PlaceState) => void) => () => void;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/** After a refusal (off, not running, signed out): try again this much later. */
export const FRAME_RETRY_MS = { refused: 2_000, unauthorized: 10_000, unreachableMax: 10_000 } as const;

/** Without a place: the frame there is now, this often, on a connection held no longer than `wait`. */
export const LOOK_MS = { every: 2_000, wait: 2_000 } as const;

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
 * Inputs the launcher answered, per Bot, in this tab: through a stream's queue or not (a Give back
 * pressed before the panel's stream connected goes straight to the launcher). A frame poll that left
 * before one of them was answered says who held control then, not now, so its word is not taken.
 */
const inputAnswers = new Map<string, number>();
const answeredInputs = (botId: string) => inputAnswers.get(botId) ?? 0;
const noteInputAnswer = (botId: string) => void inputAnswers.set(botId, answeredInputs(botId) + 1);

/** Sends one input straight to the launcher (not a stream's queue), counted as the stream's own are. */
export async function postComputerInput(client: ComputerControl, botId: string, input: Parameters<ComputerControl["computer"]["input"]>[1]) {
  const result = await client.computer.input(botId, input);
  if (result.ok) noteInputAnswer(botId);
  return result;
}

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
  let place: PlaceState = options.place === undefined ? "held" : "asking";
  const watching = () => visibility.visible() && (place === "held" || place === "none");
  const unsubscribe = visibility.subscribe(() => {
    if (!visibility.visible()) inFlight?.abort();
    wake?.();
  });
  const givePlaceBack = options.place?.((next) => {
    place = next;
    inFlight?.abort();
    wake?.();
  });
  const untilWatching = () =>
    new Promise<void>((resolve) => {
      if (stopped || watching()) return resolve();
      wake = () => {
        if (stopped || watching()) {
          wake = null;
          resolve();
        }
      };
    });

  async function loop() {
    let after = -1;
    let failures = 0;
    while (!stopped) {
      if (!watching()) {
        if (!visibility.visible()) setConnected(false);
        await untilWatching();
        continue;
      }
      const mine = new AbortController();
      inFlight = mine;
      const look = place === "none";
      const tooLong = look ? setTimeout(() => mine.abort(), LOOK_MS.wait) : null;
      // A poll that left before the latest input answer says who held control then, not now (a Give
      // back answered "agent" while a poll that left earlier still carried "you", H16): answeredInputs.
      const answersBefore = answeredInputs(botId);
      const result = await client.computer.frame(botId, look ? -1 : after, { signal: mine.signal });
      if (tooLong !== null) clearTimeout(tooLong);
      inFlight = null;
      if (stopped) break;
      if (result.ok) {
        failures = 0;
        setConnected(true);
        const frame = result.value;
        if (frame === null) continue;
        after = frame.seq;
        if (answeredInputs(botId) === answersBefore) setController(frame.controller);
        if (viewport?.width !== frame.width || viewport.height !== frame.height) {
          viewport = { width: frame.width, height: frame.height };
          handlers.onViewport(viewport);
        }
        handlers.onFrame(frame.jpeg.buffer.slice(frame.jpeg.byteOffset, frame.jpeg.byteOffset + frame.jpeg.byteLength) as ArrayBuffer);
        const wait = look ? LOOK_MS.every : (options.frameInterval?.() ?? 0);
        if (wait > 0) await sleep(wait);
        continue;
      }
      // Let go on purpose: its place came or went, or nothing new was painted while it looked.
      if (mine.signal.aborted && visibility.visible()) {
        if (look && place === "none") await sleep(LOOK_MS.every);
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
        const result = await postComputerInput(client, botId, input);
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
      givePlaceBack?.();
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

/** The computer status as a screen reads it, from its topic on the launcher's stream. */
export function computerState(resource: Resource<ComputerInfo>): LauncherComputerState {
  switch (resource.status) {
    case "no-control":
      return { status: "no-launcher" };
    case "loading":
      return { status: "loading" };
    case "ready":
      return { status: "ready", info: resource.value };
    case "error":
      // An older launcher or a sidecar has no computer.
      return resource.httpStatus === 503 || resource.httpStatus === 404 ? { status: "unavailable" } : { status: "error", error: resource.error, info: resource.value };
  }
}

/**
 * A Bot's computer status from its launcher, live on the launcher's stream (it re-reads a watched
 * computer every 2 s and pushes only changes). `refresh()` reads now; `apply(info)` takes an answer a write returned.
 */
export function useLauncherComputer(botId: string | null): LauncherComputerState & { readonly refresh: () => void; readonly apply: (info: ComputerInfo) => void } {
  const control = useLauncherControl();
  const state = computerState(useLauncherTopic(computerTopic, botId, control));
  const refresh = useCallback(() => {
    if (botId !== null) void refreshTopic(computerTopic, botId, control);
  }, [botId, control]);
  const apply = useCallback((info: ComputerInfo) => {
    if (botId !== null) applyTopic(computerTopic, botId, info, control);
  }, [botId, control]);
  return { ...state, refresh, apply };
}

/**
 * Whether Bots have a computer on this install (v0.7 §0: hide what isn't built here): false when the
 * launcher has none (503/404: macOS today, a sidecar) or there is no launcher, true when it answers,
 * null until it does (or when it can't be reached: nothing is hidden on a guess).
 */
export function useComputerAvailable(botId: string | null): boolean | null {
  const control = useLauncherControl();
  const state = useLauncherComputer(botId);
  if (control === null) return false;
  return state.status === "ready" ? true : state.status === "unavailable" ? false : null;
}

/**
 * The host's newest pending ask's summary for a Bot (`pending.at(-1).summary`), while `active` (a
 * computer confirm card waits whose call carries none: Codex drops it).
 */
export function useComputerPendingSummary(botId: string | null, active: boolean): string | null {
  const state = useLauncherComputer(active ? botId : null);
  return active && state.status === "ready" ? (state.info.pending.at(-1)?.summary ?? null) : null;
}

/**
 * When the Bot's computer was turned off: `offSince` only while the launcher says it is off now; on
 * now, or no answer, null (review S2: a stale `offSince` after Off → On marked a real failure "off").
 */
export function offSinceOf(state: LauncherComputerState): string | null {
  return state.status === "ready" && !state.info.enabled ? state.info.offSince : null;
}

/**
 * When the Bot's computer was turned off (`offSinceOf`), watched while the chat has failed browser
 * calls (`failedCalls`), so such a call reads "Tried to use its computer, which is off" (bot-kit
 * computerCallWhileOff).
 */
export function useComputerOffSince(botId: string | null, failedCalls: number): string | null {
  const state = useLauncherComputer(failedCalls === 0 ? null : botId);
  return failedCalls === 0 ? null : offSinceOf(state);
}
