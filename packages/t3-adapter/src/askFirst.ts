/**
 * Nothing goes to a server until the app says it may (`T3Host.askFirst`): every road from this
 * adapter to a server passes `makeServerGate`: each HTTP request, the WebSocket (and with it the
 * ticket in its address), an upload's bytes, and a file the app loads by its signed address.
 *
 * bot-web asks the launcher who holds the server's port. While the server is down any program can
 * take that port, and a page that only retried would send it its session.
 *
 * A connection that is open needs no question for each request: once a socket opened after a yes, and
 * the same server process still held the port afterwards, its far end is that server for as long as it
 * stays open. Requests then go straight out until it closes.
 */
import type { WebSocketLike } from "effect/socket/Socket";

import type { QuestionsOut } from "./askingClock.ts";

const ASK_AGAIN_MS = 1_000;

/**
 * Resolves when `url`'s server may be sent something now; rejects (nothing is sent) with why not.
 * `unanswered: true` on what it rejects with: nobody answered the question, rather than a no.
 * `pairing`: a request of a pairing's own, which carries no sign-in (`isPairing`).
 * `asking`: given each question the app sends out for it, and nothing else it waits for: the connection's limits
 * stand still meanwhile (askingClock.ts). Around a wait for a pairing they would hold up the pairing's own.
 */
export type AskFirst = (url: string, since?: Asked, pairing?: boolean, asking?: QuestionsOut["during"]) => Promise<Asked>;
/** One yes. `still`: asked with an earlier one (`since`), and the server has been the same process since then. */
export interface Asked {
  readonly still: boolean;
  /** The app's own, handed back to it with the next question. */
  readonly answer: unknown;
}
const unanswered = (cause: unknown) => (cause as { readonly unanswered?: unknown } | null)?.unanswered === true;

type Listener = Parameters<WebSocketLike["addEventListener"]>[1];
type ListenerType = Parameters<WebSocketLike["addEventListener"]>[0];

/** Loopback and "any address", as a parsed URL spells them; [::ffff:7f00:1] and [::7f00:1] are 127.0.0.1. */
const THIS_COMPUTER = /^(?:127(?:\.\d+){3}|(?:[^.]+\.)*localhost\.?|0\.0\.0\.0|\[::(?:1|ffff:0:0|(?:ffff:)?7f[0-9a-f]{2}:[0-9a-f]{1,4})?\])$/;
const ADDRESS = /^(?:\d+(?:\.\d+){3}|\[.*\])$/;
/**
 * Whether `address` counts as a port of the computer the browser runs on. On a page of this computer
 * that is every address but one plainly elsewhere: https (a certificate names it), or another
 * computer's number. A plain http name may mean this computer (its own name, one in its hosts file), so
 * it is asked about, and gets nothing unless OpenBots' own server is there.
 */
export function onThisComputer(address: string, page: string | undefined = globalThis.location?.hostname): boolean {
  const { hostname, protocol } = new URL(address);
  if (THIS_COMPUTER.test(hostname)) return true;
  return page !== undefined && THIS_COMPUTER.test(page) && protocol !== "https:" && protocol !== "wss:" && !ADDRESS.test(hostname);
}

/**
 * Any spelling of this computer (`localhost`, [::1], a name) as 127.0.0.1, the only address OpenBots
 * listens on. A browser may try [::1] first, where another program can have the same port number.
 */
export function onIpv4(address: string): string {
  if (!onThisComputer(address)) return address;
  const url = new URL(address);
  if (url.hostname === "127.0.0.1") return address;
  url.hostname = "127.0.0.1";
  return url.toString();
}

/** What a pairing sends: it finds the server, then swaps the code. A request with a sign-in in its headers is never one. */
const PAIRING_PATHS: ReadonlySet<string> = new Set(["/.well-known/t3/environment", "/oauth/token"]);
const isPairing = (url: string, headers: Headers) => PAIRING_PATHS.has(new URL(url).pathname) && !headers.has("authorization") && !headers.has("dpop");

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
  /** `asking` for each question something waits for before it is sent. */
  readonly during?: QuestionsOut["during"];
}): ServerGate {
  /** The open sockets whose far end is known to be the server, by its host and port. */
  const known = new Map<string, Set<WebSocket>>();
  /** A question under way, shared: its answer is looked at after whoever joins it asked. */
  const asking = new Map<string, Promise<Asked>>();
  const hostOf = (url: string) => new URL(url).host;

  const ask = (url: string, pairing = false): Promise<Asked> => {
    // A pairing's yes may be another launcher's: no other request goes by it.
    const about = `${pairing ? "pairing " : ""}${hostOf(url)}`;
    const under = asking.get(about);
    if (under !== undefined) return under;
    const question = options.askFirst(url, undefined, pairing, options.during).finally(() => asking.delete(about));
    asking.set(about, question);
    return question;
  };
  const isKnown = (url: string) => [...(known.get(hostOf(url)) ?? [])].some((socket) => socket.readyState === 1);

  const before = async (address: string, pairing = false): Promise<string> => {
    const url = onIpv4(address);
    if (!isKnown(url)) await ask(url, pairing);
    return url;
  };

  /**
   * The second question, once the socket is open: is it still the server of the first yes? Then the
   * socket's far end is that server, and it stands for it until it closes. Anything else closes it: a
   * server that ended took its sockets with it, so one still open may be another program's.
   */
  const confirm = (socket: WebSocket, url: string, first: Asked) => {
    const host = hostOf(url);
    const sockets = known.get(host) ?? new Set();
    known.set(host, sockets);
    socket.addEventListener("close", () => sockets.delete(socket));
    const again = () => {
      if (socket.readyState !== 1) return;
      options.askFirst(url, first).then(
        ({ still }) => {
          if (!still) socket.close();
          else if (socket.readyState === 1) sockets.add(socket);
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
    ask(url).then((first) => {
      if (state === 3) return;
      const opened = options.openSocket(url, protocols);
      if (binaryType !== null) opened.binaryType = binaryType;
      opened.addEventListener("open", () => confirm(opened, url, first), { once: true });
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
    before: (url) => before(url),
    fetch: async (input, init) => {
      const address = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const headers = new Headers(init?.headers ?? (typeof input === "object" && "headers" in input ? input.headers : undefined));
      const url = await before(address, isPairing(address, headers));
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
