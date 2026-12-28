// The CLI's requests to its launcher API, each on a connection of its own (never a kept-alive one).
//
// `fetch` keeps a connection open after an answer and sends the next request to that origin on it.
// A launcher API that stalls past its keep-alive limit (a loaded machine, a synchronous handler)
// closes that idle connection when it resumes, before it reads the request already waiting there:
// the request fails "fetch failed" (ECONNRESET), and fetch does not retry a POST. `pair` hit it
// with the pairing-ticket POST sent after the challenge's connection sat idle while the server's
// CLI made the pairing code. A fresh connection has nothing to lose that way.
import * as http from "node:http";
import { Readable } from "node:stream";

/**
 * `fetch(url, { method, headers, body, signal })` over a new connection (`agent: false`): a
 * `Response`. Redirects are never followed (a 3xx comes back as it is). Plain http only.
 * `createConnection`: makes that connection (serverGuard.mjs `checkedConnection`); Node ignores it
 * beside an `agent`, so then there is none. `stream`: the answer's body as it comes, for one that doesn't end.
 */
export function freshFetch(url, { method = "GET", headers = {}, body, signal, createConnection, stream = false } = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    if (target.protocol !== "http:") throw new TypeError(`freshFetch is for http, not ${target.protocol}`);
    const request = http.request(
      { host: target.hostname, port: target.port || 80, path: `${target.pathname}${target.search}`, method, headers, ...(createConnection ? { createConnection } : { agent: false }), ...(signal ? { signal } : {}) },
      (response) => {
        const answer = (body) => {
          const status = response.statusCode ?? 0;
          const empty = status === 204 || status === 304 || method === "HEAD";
          const fields = new Headers();
          for (const [name, value] of Object.entries(response.headers)) {
            for (const each of Array.isArray(value) ? value : [value]) if (each !== undefined) fields.append(name, each);
          }
          resolve(new Response(empty ? null : body, { status, statusText: response.statusMessage ?? "", headers: fields }));
        };
        if (stream) return answer(Readable.toWeb(response));
        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("error", reject);
        response.on("end", () => answer(Buffer.concat(chunks)));
      },
    );
    request.on("error", reject);
    request.end(body);
  });
}
