// A CONNECT proxy on 127.0.0.1 that records what reaches it: each CONNECT's target, whether it
// carried a Proxy-Authorization, and the bytes each way; any plain (non-CONNECT) request too, which
// it refuses. The launcher's download tests (apps/openbots/test/downloadFetch.test.mjs) and the
// by-hand check `scripts/qa/proxy-record.mjs` use it to show what a person's proxy sees.
//
// `route(target)` says where a tunnel goes: `{ host, port }` (a test's own https stub), or
// undefined for the target itself (the real host, for the by-hand check); null refuses it (403).
import * as http from "node:http";
import * as net from "node:net";

/** Starts the proxy: `{ port, url, seen, close }`; `seen` is the list of what reached it, oldest first. */
export async function startRecordingProxy({ port = 0, route = () => undefined, onRecord = () => {} } = {}) {
  const seen = [];
  const sockets = new Set();
  const server = http.createServer((request, response) => {
    const entry = { kind: "request", method: request.method, target: request.url, host: request.headers.host ?? null, auth: request.headers["proxy-authorization"] !== undefined, authorization: request.headers.authorization !== undefined };
    seen.push(entry);
    onRecord(entry);
    request.resume();
    response.writeHead(403, { "content-type": "text/plain" }).end("this proxy takes CONNECT only\n");
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  server.on("connect", (request, client, head) => {
    const entry = { kind: "connect", target: request.url, auth: request.headers["proxy-authorization"] ?? null, up: head.length, down: 0, at: new Date().toISOString() };
    seen.push(entry);
    const match = /^(.+):(\d+)$/.exec(request.url ?? "");
    const where = match ? route(request.url) : null;
    if (where === null || !match) {
      entry.refused = true;
      onRecord(entry);
      client.end("HTTP/1.1 403 Forbidden\r\ncontent-length: 0\r\n\r\n");
      return;
    }
    const { host, port: targetPort } = where ?? { host: match[1].replace(/^\[(.*)\]$/, "$1"), port: Number(match[2]) };
    const upstream = net.connect(targetPort, host);
    sockets.add(upstream);
    upstream.on("close", () => sockets.delete(upstream));
    const done = () => {
      if (entry.closed) return;
      entry.closed = true;
      onRecord(entry);
    };
    upstream.on("connect", () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length > 0) upstream.write(head);
      client.on("data", (chunk) => {
        entry.up += chunk.length;
      });
      upstream.on("data", (chunk) => {
        entry.down += chunk.length;
      });
      client.pipe(upstream);
      upstream.pipe(client);
    });
    upstream.on("error", (error) => {
      entry.error = error.code ?? error.message;
      client.destroy();
      done();
    });
    client.on("error", () => upstream.destroy());
    client.on("close", () => {
      upstream.destroy();
      done();
    });
    upstream.on("close", () => {
      client.destroy();
      done();
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  const bound = server.address().port;
  return {
    port: bound,
    url: `http://127.0.0.1:${bound}`,
    seen,
    close: () =>
      new Promise((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}
