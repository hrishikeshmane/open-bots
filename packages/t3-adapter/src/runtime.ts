/**
 * The Effect runtime behind every server-backed atom: all of T3
 * client-runtime's layer wiring and platform services, over a tiny host.
 *
 * Mirrors T3's apps/web/src/connection/runtime.ts minus the web-only pieces
 * (same-origin primary environment, desktop bridge, T3 Connect relay, pull
 * request diffs, background-activity reporting), with the bearer-only
 * platform of T3's apps/mobile/src/connection/platform.ts. bot-web is served
 * from its own origin, so there is no primary environment, no desktop bridge,
 * no relay and no SSH: those capabilities are stubbed as unsupported.
 *
 * T3 churn in `connection`, `platform`, `relay`, `rpc` and `state/session`
 * lands here and nowhere else.
 */
import "./english.ts";
import { Connection, ConnectionBlockedError, Connectivity, Wakeups } from "@t3tools/client-runtime/connection";
import { ClientCapabilities, Persistence, PlatformConnectionSource } from "@t3tools/client-runtime/platform";
import { ManagedRelay } from "@t3tools/client-runtime/relay";
import { layerRemoteHttpClient } from "@t3tools/client-runtime/rpc";
import { createEnvironmentCatalogAtoms } from "@t3tools/client-runtime/state/connections";
import { createOrchestrationEnvironmentAtoms } from "@t3tools/client-runtime/state/orchestration";
import { createEnvironmentCommand } from "@t3tools/client-runtime/state/runtime";
import { createServerEnvironmentAtoms } from "@t3tools/client-runtime/state/server";
import { createEnvironmentSessionAtoms } from "@t3tools/client-runtime/state/session";
import { createEnvironmentShellAtoms, ShellSnapshotLoader } from "@t3tools/client-runtime/state/shell";
import {
  BoundedThreadSnapshotLoader,
  createEnvironmentThreadStateAtoms,
  createOlderSettledThreadAtoms,
  createThreadEnvironmentAtoms,
  ThreadHistoryController,
} from "@t3tools/client-runtime/state/threads";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as ClientState from "@t3tools/client-runtime/state/client-state";
import { RelayWebClientId } from "@t3tools/contracts/relay";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import { Atom } from "effect/reactivity";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";

import { makeQuestionsOut, type QuestionsOut } from "./askingClock.ts";
import { makeServerGate, openGate, type AskFirst, type ServerGate } from "./askFirst.ts";
import { layerFirstConnection } from "./firstConnection.ts";
import { layerWithStorage, type KeyValueStorage } from "./storage.ts";

export { memoryStorage, type KeyValueStorage } from "./storage.ts";

/** What the adapter needs from the app it runs in. bot-web: localStorage + window/document events. */
export interface T3Host {
  /** Durable storage for saved servers and their bearer credentials. */
  readonly storage: KeyValueStorage;
  /**
   * IndexedDB, for the orchestration cache (the roster and chats paint from disk on a reload).
   * Without it (Node, tests) nothing is cached and every load resynchronizes from zero.
   */
  readonly indexedDB?: IDBFactory;
  /**
   * May the cache read and write that server's data now? The app's rule (bot-web keptData.ts: not
   * once signed out, not after a week without a connection the server accepted). Default: always.
   */
  readonly mayKeep?: (environmentId: string) => boolean;
  /** Shown to the server in its connected-clients list. */
  readonly client: {
    readonly label: string;
    readonly appVersion: string;
    readonly deviceType: "desktop" | "mobile" | "tablet";
  };
  /** Network status, so the supervisor stops retrying while offline. */
  readonly network?: {
    readonly status: () => "unknown" | "online" | "offline";
    readonly subscribe: (listener: (status: "online" | "offline") => void) => () => void;
  };
  /** Fires when the app becomes active again (tab visible), so connections retry at once. */
  readonly onActive?: (listener: () => void) => () => void;
  readonly fetch?: typeof globalThis.fetch;
  /**
   * Asked before anything goes to a server, and before each new socket (askFirst.ts): resolves when
   * it may be sent something now, rejects and nothing is sent. The connection then tries again at
   * its own pace. Default: never asked.
   */
  readonly askFirst?: AskFirst;
}

const unsupported = (detail: string) => new ConnectionBlockedError({ reason: "unsupported", detail });

/**
 * The global WebSocket, except that a send on a socket already closing is dropped quietly. Effect's
 * socket writer sends without checking the state, so a request that races the server's close (the
 * launcher stopping, a restart) made Chrome log "WebSocket is already in CLOSING or CLOSED state"
 * as a page error; the browser drops that data anyway, and the client reconnects on the close.
 */
function openSocket(url: string, protocols?: string | Array<string>): WebSocket {
  const socket = new globalThis.WebSocket(url, protocols);
  const send = socket.send.bind(socket);
  socket.send = (data) => {
    if (socket.readyState === globalThis.WebSocket.CLOSING || socket.readyState === globalThis.WebSocket.CLOSED) return;
    send(data);
  };
  return socket;
}

function gateOf(host: T3Host, questions: QuestionsOut): ServerGate {
  const doFetch: typeof globalThis.fetch = host.fetch ?? ((input, init) => globalThis.fetch(input, init));
  return host.askFirst === undefined ? openGate({ fetch: doFetch, openSocket }) : makeServerGate({ askFirst: host.askFirst, fetch: doFetch, openSocket, during: questions.during });
}

function hostLayer(host: T3Host, gate: ServerGate, questions: QuestionsOut) {
  const layerHttpClient = layerRemoteHttpClient(gate.fetch);

  /**
   * T3 Connect (the pingdotgg relay) is not used: the relay client points at
   * an invalid URL and is never called, because the cloud session is always
   * signed out (below). The DPoP signer refuses to sign.
   */
  const layerNoRelay = ManagedRelay.layer({ relayUrl: "http://relay.invalid", clientId: RelayWebClientId }).pipe(
    Layer.provideMerge(
      Layer.succeed(
        ManagedRelay.ManagedRelayDpopSigner,
        ManagedRelay.ManagedRelayDpopSigner.of({
          thumbprint: Effect.fail(
            new ManagedRelay.ManagedRelayDpopKeyLoadError({ keyStore: "indexed-db", cause: "Remote connect is disabled in OpenBots" }),
          ),
          createProof: Effect.fn("ManagedRelay.ManagedRelayDpopSigner.createProof")((input) =>
            Effect.fail(
              new ManagedRelay.ManagedRelayDpopProofCreationError({
                method: input.method,
                url: input.url,
                cause: "Remote connect is disabled in OpenBots",
              }),
            ),
          ),
        }),
      ),
    ),
    Layer.provide(layerHttpClient),
  );

  const layerConnectivity = Connectivity.layer({
    status: Effect.sync(() => host.network?.status() ?? "unknown"),
    changes: Stream.callback((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => host.network?.subscribe((status) => Queue.offerUnsafe(queue, status)) ?? (() => {})),
        (unsubscribe) => Effect.sync(unsubscribe),
      ).pipe(Effect.asVoid),
    ),
  });

  const layerWakeups = Wakeups.layer({
    changes: Stream.callback<"application-active">((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => host.onActive?.(() => Queue.offerUnsafe(queue, "application-active")) ?? (() => {})),
        (unsubscribe) => Effect.sync(unsubscribe),
      ).pipe(Effect.asVoid),
    ),
  });

  const layerCapabilities = Layer.effectContext(
    Effect.sync(() =>
      Context.make(
        ClientCapabilities.CloudSession,
        ClientCapabilities.CloudSession.of({
          identity: Effect.succeedNone,
          clerkToken: Effect.fail(unsupported("Remote connect is not used by OpenBots.")),
        }),
      ).pipe(
        Context.add(
          ClientCapabilities.PrimaryEnvironmentAuth,
          ClientCapabilities.PrimaryEnvironmentAuth.of({ bearerToken: Effect.succeedNone }),
        ),
        Context.add(
          ClientCapabilities.RelayDeviceIdentity,
          ClientCapabilities.RelayDeviceIdentity.of({ deviceId: Effect.succeedNone }),
        ),
        Context.add(
          ClientCapabilities.ClientPresentation,
          ClientCapabilities.ClientPresentation.of({
            metadata: {
              label: host.client.label,
              deviceType: host.client.deviceType,
              surface: "web",
              webDeployment: "hosted",
              appVersion: host.client.appVersion,
            },
          }),
        ),
        Context.add(
          ClientCapabilities.SshEnvironmentGateway,
          ClientCapabilities.SshEnvironmentGateway.of({
            provision: Effect.fn("ClientCapabilities.SshEnvironmentGateway.provision")(() => Effect.fail(unsupported("SSH environments are not available in OpenBots."))),
            prepare: Effect.fn("ClientCapabilities.SshEnvironmentGateway.prepare")(() => Effect.fail(unsupported("SSH environments are not available in OpenBots."))),
            disconnect: Effect.fn("ClientCapabilities.SshEnvironmentGateway.disconnect")(() => Effect.void),
          }),
        ),
      ),
    ),
  );

  /** No platform-managed environments: every server is added by pairing. */
  const layerPlatformConnectionSource = Layer.succeed(
    PlatformConnectionSource.PlatformConnectionSource,
    PlatformConnectionSource.PlatformConnectionSource.of({ registrations: Stream.empty }),
  );

  const layerEnvironmentOwnedDataCleanup = Layer.succeed(
    Persistence.EnvironmentOwnedDataCleanup,
    Persistence.EnvironmentOwnedDataCleanup.of({ clear: Effect.fn("Persistence.EnvironmentOwnedDataCleanup.clear")(() => Effect.void) }),
  );

  /** Every socket through the gate (askFirst.ts). */
  const layerWebSocketConstructor = Layer.succeed(Socket.WebSocketConstructor)((url, protocols) => {
    if (protocols !== undefined && typeof protocols !== "string" && !Array.isArray(protocols)) {
      throw new TypeError("WebSocket client options are not supported by the global WebSocket constructor");
    }
    return gate.socket(url, protocols);
  });

  /** Command ids and other randomness come from WebCrypto (T3 web's own layers, cloud/dpop.ts). */
  const layerCrypto = Digest.layerWebCrypto.pipe(Layer.provideMerge(SecureRandom.layerWebCrypto));

  const layerPlatform = Layer.mergeAll(
    layerWithStorage(host.storage, host.indexedDB, host.mayKeep),
    layerConnectivity,
    layerWakeups,
    layerCapabilities,
    layerPlatformConnectionSource,
    layerEnvironmentOwnedDataCleanup,
  );

  const layerTransport = Layer.mergeAll(layerHttpClient, layerWebSocketConstructor, layerNoRelay);

  const layerSnapshotLoaders = Layer.mergeAll(
    ShellSnapshotLoader.layer,
    BoundedThreadSnapshotLoader.layer,
    ThreadHistoryController.layer,
  );

  // T3's sync engines, one per server or thread, under every atom below (their layer, as T3 web has it).
  return ClientState.layer({ usageLimitSources: true }).pipe(
    Layer.provideMerge(layerSnapshotLoaders),
    Layer.provideMerge(layerFirstConnection),
    Layer.provideMerge(Connection.layerWithOptions({ usageLimitSources: true })),
    Layer.provideMerge(Layer.mergeAll(layerTransport, layerPlatform, layerCrypto)),
    Layer.provideMerge(questions.layer),
  );
}

/**
 * Builds the runtime and the shared client-runtime atom families every area
 * derives from. Create ONE per app (bot-web: `~/connection/client.ts`), so all
 * features observe the same subscriptions.
 *
 * Adapter-internal (not exported from the package): `core` holds raw
 * client-runtime atoms, which area modules map to plain types.
 */
export function makeT3Runtime(host: T3Host) {
  const questions = makeQuestionsOut();
  const gate = gateOf(host, questions);
  const atomRuntime = Atom.runtime(hostLayer(host, gate, questions));
  const catalog = createEnvironmentCatalogAtoms(atomRuntime);
  const shell = createEnvironmentShellAtoms(atomRuntime);
  // The shell keeps only the newest settled chats (#24723): these read the older ones in pages.
  const olderSettled = createOlderSettledThreadAtoms(atomRuntime, shell.stateAtom);
  const session = createEnvironmentSessionAtoms(atomRuntime);
  const server = createServerEnvironmentAtoms(atomRuntime, {
    initialConfigValueAtom: session.initialConfigValueAtom,
  });
  const snapshotAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => Option.getOrNull(get(shell.stateValueAtom(environmentId)).snapshot)),
  );
  /** Thread commands (create, pin, settle, runtime mode, turns, approvals, …). */
  const threads = createThreadEnvironmentAtoms(atomRuntime, snapshotAtom, shell.commandHistoryAtom);
  /** One thread's live projection (snapshot, then events), for thread.ts. */
  const threadState = createEnvironmentThreadStateAtoms(atomRuntime);
  /** Orchestration queries (cross-chat message search), for search.ts. */
  const orchestration = createOrchestrationEnvironmentAtoms(atomRuntime);
  /** Ends when a server's first connection is made or can't be (firstConnection.ts): what a command checks right before it sends is checked after this. */
  const firstConnection = createEnvironmentCommand(atomRuntime, { label: "t3-adapter:first-connection", execute: (_input: null) => Effect.void });
  return { core: { firstConnection, gate, atomRuntime, catalog, shell, olderSettled, session, server, threads, threadState, orchestration } } as const;
}

export type T3Runtime = ReturnType<typeof makeT3Runtime>;
