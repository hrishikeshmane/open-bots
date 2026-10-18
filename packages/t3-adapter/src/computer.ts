/**
 * A Bot's computer: T3's server browser for its thread. When the server has the `serverBrowser`
 * capability, `preview.*` tabs with `runtime: "server"` run in headless Chromium on the T3 host
 * (an agent opens them with T3's preview tools) and any client can watch them over
 * `/api/preview-stream`, and take control.
 *
 *   computerAtom(env, thread)     the thread's tabs, live (`preview.list`, re-read on every
 *                                 `subscribePreviewEvents` event), or "unsupported"
 *   streamAccessAtom(env)         where to connect, with a short-lived ws ticket (refresh it with
 *                                 the atom registry before reconnecting)
 *   connectStream(access, …)      client-runtime's stream client: JPEG frames, viewport, control
 *   framePainter(canvas)          client-runtime's painter (one decode at a time, latest frame wins)
 *
 * Nothing here fakes a screen: no tab, no frames.
 */
import {
  createPreviewFramePainter,
  createPreviewStreamClient,
  PREVIEW_STREAM_BASE_PATH,
  previewStreamHostSetupMessage,
} from "@t3tools/client-runtime/preview/server-browser-stream";
import { resolveDeviceHubAccess } from "@t3tools/client-runtime/state/deviceHubAccess";
import { createEnvironmentRpcQueryAtomFamily, createEnvironmentRpcSubscriptionAtomFamily } from "@t3tools/client-runtime/state/runtime";
import { WS_METHODS, type EnvironmentId, type PreviewSessionSnapshot } from "@t3tools/contracts";
import { ThreadId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";

import { describeError } from "./commands.ts";
import type { T3Runtime } from "./runtime.ts";
import type {
  ComputerAccessState,
  ComputerStreamAccess,
  ComputerStreamClient,
  ComputerStreamEvents,
  ComputerTabView,
  ComputerView,
} from "./types.ts";

/** A preview session snapshot → our tab view (pure, tested). */
export function toComputerTab(session: PreviewSessionSnapshot): ComputerTabView {
  const nav = session.navStatus as { readonly _tag: string; readonly url?: string; readonly title?: string; readonly description?: string; readonly code?: number };
  const state = nav._tag === "Idle" ? "idle" : nav._tag === "Loading" ? "loading" : nav._tag === "Success" ? "loaded" : nav._tag === "LoadFailed" ? "failed" : nav._tag.toLowerCase();
  return {
    tabId: session.tabId,
    url: nav.url ?? null,
    title: nav.title?.trim() ? nav.title : null,
    state,
    failure: nav._tag === "LoadFailed" ? (nav.description || `Error ${nav.code ?? ""}`.trim()) : null,
    runtime: session.runtime ?? "desktop",
    agentOwned: session.automationOwner !== undefined,
    revealed: session.reveal === true,
    updatedAt: session.updatedAt,
  };
}

const LOADING: ComputerView = Object.freeze({ status: "loading", error: null, tabs: [] });
const NO_COMPUTER = Atom.make<ComputerView>(LOADING);
const NO_ACCESS = Atom.make<ComputerAccessState>({ status: "loading" });

export function makeComputer(rt: T3Runtime) {
  const { atomRuntime, server, session } = rt.core;
  const events = createEnvironmentRpcSubscriptionAtomFamily(atomRuntime, {
    label: "t3-adapter:computer:events",
    tag: WS_METHODS.subscribePreviewEvents,
  });
  // Re-read whenever any preview event arrives (events carry one tab; the list is the truth).
  const list = createEnvironmentRpcQueryAtomFamily(atomRuntime, {
    label: "t3-adapter:computer:list",
    tag: WS_METHODS.previewList,
    staleTimeMs: 2_000,
    refreshTrigger: ({ environmentId }) => events({ environmentId, input: {} }),
  });

  const computerFamily = Atom.family((key: string) => {
    const [environmentId, threadId] = JSON.parse(key) as [EnvironmentId, string];
    return Atom.make((get): ComputerView => {
      const config = get(server.configValueAtom(environmentId));
      if (config === null) return LOADING;
      if (config.environment.capabilities.serverBrowser !== true) return { status: "unsupported", error: null, tabs: [] };
      const result = get(list({ environmentId, input: { threadId: ThreadId.make(threadId) } }));
      if (AsyncResult.isSuccess(result)) {
        return {
          status: "ready",
          error: null,
          tabs: result.value.sessions.filter((snapshot) => snapshot.threadId === threadId).map(toComputerTab),
        };
      }
      if (AsyncResult.isFailure(result)) return { status: "error", error: describeError(Cause.squash(result.cause)), tabs: [] };
      return LOADING;
    }).pipe(Atom.withLabel(`t3-adapter:computer:${key}`));
  });

  // A fresh ticket per read; the web client keeps it a minute (tickets live five).
  const accessFamily = Atom.family((environmentId: EnvironmentId) => {
    const resolved = atomRuntime
      .atom((get) => {
        const prepared = Option.getOrNull(get(session.preparedConnectionValueAtom(environmentId)));
        if (prepared === null) return Effect.never;
        return resolveDeviceHubAccess({ prepared, hubBasePath: PREVIEW_STREAM_BASE_PATH });
      })
      .pipe(Atom.setIdleTTL(60_000), Atom.withLabel(`t3-adapter:computer:access:${environmentId}`));
    return Atom.make((get): ComputerAccessState => {
      const result = get(resolved);
      if (AsyncResult.isSuccess(result)) {
        const access = result.value;
        return { status: "ready", access: { httpBase: access.httpBase, wsBase: access.wsBase, query: { ...access.query }, credentials: access.credentials } };
      }
      if (AsyncResult.isFailure(result)) return { status: "error", error: describeError(Cause.squash(result.cause)) };
      return { status: "loading" };
    });
  });

  return {
    /** The thread's computer tabs, live; "unsupported" when the server has no server browser. */
    computerAtom: (environmentId: EnvironmentId | null, threadId: string | null) =>
      environmentId === null || threadId === null ? NO_COMPUTER : computerFamily(JSON.stringify([environmentId, threadId])),
    /** Stream access for this server (refresh it in the registry before a reconnect). */
    streamAccessAtom: (environmentId: EnvironmentId | null) => (environmentId === null ? NO_ACCESS : accessFamily(environmentId)),
    /**
     * Connects to a tab's stream. `interactive: false` watches only (no automatic control
     * grants); a viewer that wants control sends `takeControl` on an interactive stream.
     */
    connectStream: (
      access: ComputerStreamAccess,
      target: { readonly threadId: string; readonly tabId: string; readonly maxWidth: number; readonly maxHeight: number; readonly interactive: boolean },
      handlers: ComputerStreamEvents,
    ): ComputerStreamClient => {
      const client = createPreviewStreamClient(
        { access, threadId: target.threadId, tabId: target.tabId, maxWidth: target.maxWidth, maxHeight: target.maxHeight, interactive: target.interactive },
        {
          onFrame: handlers.onFrame,
          onViewport: handlers.onViewport,
          onConnectedChange: handlers.onConnectedChange,
          onUnauthorized: handlers.onUnauthorized,
          ...(handlers.onControl ? { onControl: (control) => handlers.onControl!({ ...control }) } : {}),
          ...(handlers.onPointer ? { onPointer: (pointer) => handlers.onPointer!({ phase: pointer.phase, x: pointer.x, y: pointer.y }) } : {}),
          ...(handlers.onGone ? { onGone: handlers.onGone } : {}),
          ...(handlers.onHostSetup ? { onHostSetup: (setup) => handlers.onHostSetup!({ need: setup.need, command: setup.command, message: previewStreamHostSetupMessage(setup) }) } : {}),
        },
      );
      return { send: (input) => client.send(input as Parameters<typeof client.send>[0]), stop: client.stop };
    },
    /** Paints JPEG frames onto a canvas, one decode at a time. */
    framePainter: (canvas: HTMLCanvasElement, onPainted?: () => void) => createPreviewFramePainter(canvas, onPainted),
  };
}

export type Computer = ReturnType<typeof makeComputer>;
