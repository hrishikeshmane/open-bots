/**
 * Nothing goes to a server until the app says it may (`T3Host.askFirst`): every road from this
 * adapter to a server passes `makeServerGate`: each HTTP request, the WebSocket (and with it the
 * ticket in its address), an upload's bytes, and a file the app loads by its signed address.
 *
 * bot-web asks the launcher who holds the server's port. While the server is down any program can
 * take that port, and a page that only retried would send it its session.
 *
 * A connection that is open needs no question for each request: once a socket opened after a yes,
 * and a second yes came right after it opened, its far end is the server for as long as it stays open.
 * Requests then go straight out until it closes.
 */
import type { WebSocketLike } from "effect/socket/Socket";

/**
 * How soon the second yes must follow the first question for the socket to stand for the server: the
 * launcher waits a second before it starts a server that ended, so none can have ended and come back
 * in between, with another program's socket open here from the moment it was gone.
 */
const SAME_SERVER_MS = 1_000;
const ASK_AGAIN_MS = 1_000;

/**
 * Resolves when `url`'s server may be sent something now; rejects (nothing is sent) with why not.
 * `unanswered: true` on what it rejects with: nobody answered the question, rather than a no.
 */
export type AskFirst = (url: string) => Promise<void>;
const unanswered = (cause: unknown) => (cause as { readonly unanswered?: unknown } | null)?.unanswered === true;

type Listener = Parameters<WebSocketLike["addEventListener"]>[1];
type ListenerType = Parameters<WebSocketLike["addEventListener"]>[0];

const THIS_COMPUTER = /^(?:127(?:\.\d+){3}|(?:[^.]+\.)*localhost|\[::1\]|\[::\]|0\.0\.0\.0)$/;
/** Whether `address` is a port of the computer the browser runs on. */
export const onThisComputer = (address: string): boolean => THIS_COMPUTER.test(new URL(address).hostname);

/**
 * Any spelling of this computer (`localhost`, [::1]) as 127.0.0.1, the only address OpenBots
 * listens on. A browser may try [::1] first, where another program can have the same port number.
 */
export function onIpv4(address: string): string {
  if (!onThisComputer(address)) return address;
  const url = new URL(address);
  if (url.hostname === "127.0.0.1") return address;
  url.hostname = "127.0.0.1";
  return url.toString();
}

export interface ServerGate {
  /** The address to use for `url` once its server may be sent something; rejects otherwise. */
  readonly before: (url: string) => Promise<string>;
  readonly fetch: typeof globalThis.fetch;
  readonly socket: (url: string, protocols?: string | Array<string>) => WebSocketLike;
}

export function makeServerGate(options: {
  readonly askFirst: AskFirst;
  readonly fetch: typeof globalThis.fetch;
  readonly openSocket: (url: string, protocols?: string | Array<string>) => WebSocket;
}): ServerGate {
  /** The open sockets whose far end is known to be the server, by its host and port. */
  const known = new Map<string, Set<WebSocket>>();
  /** A question under way, shared: its answer is looked at after whoever joins it asked. */
  const asking = new Map<string, Promise<void>>();
  const hostOf = (url: string) => new URL(url).host;

  const ask = (url: string): Promise<void> => {
    const host = hostOf(url);
    const under = asking.get(host);
    if (under !== undefined) return under;
    const question = options.askFirst(url).finally(() => asking.delete(host));
    asking.set(host, question);
    return question;
  };
  const isKnown = (url: string) => [...(known.get(hostOf(url)) ?? [])].some((socket) => socket.readyState === 1);

  const before = async (address: string): Promise<string> => {
    const url = onIpv4(address);
    if (!isKnown(url)) await ask(url);
    return url;
  };

  /** The second question, once the socket is open: a yes and it stands for the server until it closes. */
  const confirm = (socket: WebSocket, url: string, askedAt: number) => {
    const host = hostOf(url);
    const sockets = known.get(host) ?? new Set();
    known.set(host, sockets);
    socket.addEventListener("close", () => sockets.delete(socket));
    const again = () => {
      if (socket.readyState !== 1) return;
      options.askFirst(url).then(
        () => {
          if (socket.readyState === 1 && performance.now() - askedAt < SAME_SERVER_MS) sockets.add(socket);
        },
        // A launcher busy for a moment says nothing about a socket that opened right after its yes.
        (cause) => void (unanswered(cause) ? setTimeout(again, ASK_AGAIN_MS) : socket.close()),
      );
    };
    again();
  };

  /** A WebSocket that connects only after the question; to its reader it is one that is still connecting. */
  const socket = (address: string, protocols?: string | Array<string>): WebSocketLike => {
    const url = onIpv4(address);
    const askedAt = performance.now();
    let real: WebSocket | null = null;
    let state = 0;
    let binaryType: BinaryType | null = null;
    const waiting: Array<{ readonly type: ListenerType; readonly listener: Listener; readonly options?: { readonly once?: boolean } }> = [];
    const refuse = (cause: unknown) => {
      if (state === 3) return;
      state = 3;
      for (const { type, listener } of [...waiting]) {
        if (type === "error") listener({ type, error: cause } as never);
        if (type === "close") listener({ type, code: 1006, reason: "" } as never);
      }
      waiting.length = 0;
    };
    ask(url).then(() => {
      if (state === 3) return;
      const opened = options.openSocket(url, protocols);
      if (binaryType !== null) opened.binaryType = binaryType;
      opened.addEventListener("open", () => confirm(opened, url, askedAt), { once: true });
      for (const { type, listener, options: how } of waiting) opened.addEventListener(type, listener as unknown as EventListener, how);
      waiting.length = 0;
      real = opened;
    }, refuse);
    return {
      get readyState() {
        return real?.readyState ?? state;
      },
      get binaryType() {
        return real?.binaryType ?? binaryType ?? "blob";
      },
      set binaryType(next: BinaryType) {
        binaryType = next;
        if (real !== null) real.binaryType = next;
      },
      addEventListener(type: ListenerType, listener: Listener, how?: { readonly once?: boolean }) {
        if (real !== null) real.addEventListener(type, listener as unknown as EventListener, how);
        else waiting.push({ type, listener, ...(how === undefined ? {} : { options: how }) });
      },
      removeEventListener(type: ListenerType, listener: Listener) {
        if (real !== null) return real.removeEventListener(type, listener as unknown as EventListener);
        const at = waiting.findIndex((entry) => entry.type === type && entry.listener === listener);
        if (at >= 0) waiting.splice(at, 1);
      },
      close(code?: number, reason?: string) {
        if (real !== null) real.close(code, reason);
        else refuse(null);
      },
      send(data: string | Uint8Array<ArrayBuffer>) {
        if (real === null) throw new DOMException("The socket is still connecting.", "InvalidStateError");
        real.send(data);
      },
    } as WebSocketLike;
  };

  return {
    before,
    fetch: async (input, init) => {
      const address = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const url = await before(address);
      init?.signal?.throwIfAborted();
      return options.fetch(typeof input === "object" && "url" in input ? new Request(url, input) : url, init);
    },
    socket,
  };
}

/** No question: the server is not on this computer's own ports (the phone app, scripts). */
export const openGate = (options: { readonly fetch: typeof globalThis.fetch; readonly openSocket: (url: string, protocols?: string | Array<string>) => WebSocket }): ServerGate => ({
  before: async (url) => url,
  fetch: options.fetch,
  socket: options.openSocket as ServerGate["socket"],
});
