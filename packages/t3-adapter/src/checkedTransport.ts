/**
 * HTTP and WebSocket over connections the caller opens (Node only; imported by script.ts alone).
 *
 * The launcher checks who holds the other end of each connection before a credential is written on
 * it (apps/openbots/src/serverGuard.mjs `checkedConnection`). Node's built-in `fetch` and
 * `WebSocket` take no connection of the caller's: `http.request` and the `ws` package do, through
 * the same `createConnection`. Each request and each socket gets a connection of its own: none is
 * pooled, reused, retried or redirected, so the one that was checked is the one written to.
 */
import * as http from "node:http";
import type { Duplex } from "node:stream";

import { WebSocket, type ClientOptions } from "ws";

/** Node's `createConnection`: hands over a connection ready to be written to, or an error. */
export type CreateConnection = (options: unknown, callback: (error: Error | null, socket?: Duplex) => void) => undefined;

/** The part of a `Response` the script client reads. */
export interface HttpAnswer {
  readonly ok: boolean;
  readonly status: number;
  readonly text: () => Promise<string>;
  readonly json: () => Promise<unknown>;
}

export interface HttpRequestInit {
  readonly method?: string;
  readonly headers: Record<string, string>;
  readonly body?: string;
  readonly signal?: AbortSignal;
}

/** The built-in fetch's own limit on a silent server (headers, then between two pieces of a body). */
const SILENCE_MS = 300_000;

/** `fetch(url, init)` on a connection from `createConnection`. Plain http only; a 3xx comes back as it is. */
export function requestOver(createConnection: CreateConnection, url: string, init: HttpRequestInit): Promise<HttpAnswer> {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    if (target.protocol !== "http:") throw new TypeError(`a checked connection is for http, not ${target.protocol}`);
    const { signal } = init;
    const fail = (error: Error) => reject(signal?.aborted ? signal.reason : error);
    // No `agent` here: Node ignores `createConnection` with one, `agent: false` included.
    const request = http.request(
      {
        host: target.hostname,
        port: target.port || 80,
        path: `${target.pathname}${target.search}`,
        method: init.method ?? "GET",
        headers: { ...init.headers, ...(init.body === undefined ? {} : { "content-length": String(Buffer.byteLength(init.body)) }) },
        createConnection: createConnection as unknown as NonNullable<http.RequestOptions["createConnection"]>,
        ...(signal ? { signal } : {}),
      },
      (response) => {
        const chunks: Array<Buffer> = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("error", fail);
        response.on("end", () => {
          const status = response.statusCode ?? 0;
          const text = Buffer.concat(chunks).toString("utf8");
          resolve({ ok: status >= 200 && status < 300, status, text: async () => text, json: async () => JSON.parse(text) as unknown });
        });
      },
    );
    request.setTimeout(SILENCE_MS, () => request.destroy(new Error(`no answer in ${SILENCE_MS / 1000} s`)));
    request.on("error", fail);
    request.end(init.body);
  });
}

/**
 * A WebSocket whose upgrade request goes out on a connection from `createConnection`. The limits on
 * a message are the ones Node 26's built-in client has; nothing is compressed (this computer only),
 * and a server that doesn't answer a close is let go after 3 s, so a command can end.
 */
export function webSocketOver(createConnection: CreateConnection, url: string, protocols?: string | Array<string>): WebSocket {
  // `closeTimeout` and `maxFragments` are in ws 8.22 and not yet in its types.
  const options: ClientOptions & { readonly closeTimeout: number; readonly maxFragments: number } = {
    createConnection: createConnection as never,
    followRedirects: false,
    perMessageDeflate: false,
    maxPayload: 128 * 1024 * 1024,
    maxFragments: 131_072,
    closeTimeout: 3_000,
  };
  return new WebSocket(url, protocols, options);
}
