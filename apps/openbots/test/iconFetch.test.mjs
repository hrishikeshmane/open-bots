// What the app icon's own GET holds (control/executorIcons.mjs iconFetch): the properties the
// global `fetch(…, { redirect: "error" })` gave for free before it was replaced (so that its name
// lookup could not hold the launcher's exit). Every server here is on 127.0.0.1 and closed in a
// finally; an IP literal never reaches a name lookup.
//
// Which of these readIcon's own checks would also catch:
//   - a redirect: readIcon refuses any answer that is not ok (a 3xx too); iconFetch refuses it
//     itself, so no caller gets a 3xx body as an answer. The Location is never asked either way
//     (http.request follows nothing); the test shows it;
//   - the size: readIcon refuses more than MAX_ICON_BYTES after the fact; only iconFetch stops
//     reading at the cap, so an answer that never ends cannot fill the launcher's memory;
//   - a cut-off answer: only iconFetch says it, and twice: Node 26 emits the response's own
//     "aborted" error (ECONNRESET) before its close, so the close check alone fails no test here;
//     the two together are what this test holds; readIcon would cache the bytes that came;
//   - another scheme (file:, data:): only iconFetch refuses it; readIcon always asks its own origin.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { iconFetch, MAX_ICON_BYTES, readIcon } from "../src/control/executorIcons.mjs";

/** A server on 127.0.0.1 answering with `handle`; `requests` counts what it was asked. */
async function localServer(handle) {
  const requests = [];
  const sockets = new Set();
  const server = http.createServer((request, response) => {
    requests.push(request.url);
    handle(request, response);
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    requests,
    sockets,
    close: () =>
      new Promise((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}

/** Settles with the promise, or rejects naming `what` after `ms`. */
const within = (promise, ms, what) =>
  Promise.race([promise, new Promise((_resolve, reject) => setTimeout(() => reject(new Error(`${what} did not settle in ${ms} ms`)), ms).unref())]);

const ICON = "4a255e631f5e08a0.png";

describe("the app icon's GET (iconFetch)", () => {
  const roots = [];
  after(() => {
    for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
  });
  /** readIcon on a scratch state, its GET sent to `origin` instead of the catalog. */
  const scratchPaths = () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-iconfetch-")));
    roots.push(root);
    return { root, executorDir: path.join(root, "executor") };
  };
  const toLocal = (origin) => (url, options) => iconFetch(`${origin}/${path.basename(new URL(url).pathname)}`, options);

  it("refuses a redirect, and never asks where it points", async () => {
    const elsewhere = await localServer((_request, response) => response.end("not an icon"));
    const redirecting = await localServer((_request, response) => {
      response.writeHead(302, { location: `${elsewhere.origin}/${ICON}`, "content-type": "image/png" });
      response.end("a redirect's own body");
    });
    try {
      await assert.rejects(within(iconFetch(`${redirecting.origin}/${ICON}`), 5_000, "the redirected GET"), /redirected/);
      const paths = scratchPaths();
      await assert.rejects(readIcon(paths, ICON, { fetchImpl: toLocal(redirecting.origin) }), /couldn't be fetched/);
      assert.equal(fs.existsSync(path.join(paths.executorDir, "icon-cache", ICON)), false, "nothing cached");
      assert.equal(redirecting.requests.length, 2);
      assert.deepEqual(elsewhere.requests, [], "the Location was asked");
    } finally {
      await redirecting.close();
      await elsewhere.close();
    }
  });

  it("stops reading at the cap from an answer that never ends, and hangs up", async () => {
    let written = 0;
    let closedAt = null;
    const chunk = Buffer.alloc(16 * 1024, 7);
    const endless = await localServer((_request, response) => {
      response.writeHead(200, { "content-type": "image/png" });
      const more = () => {
        while (!response.destroyed && response.write(chunk)) written += chunk.length;
        if (!response.destroyed) response.once("drain", () => ((written += chunk.length), more()));
      };
      response.socket.once("close", () => (closedAt = Date.now()));
      more();
    });
    try {
      const answered = await within(iconFetch(`${endless.origin}/${ICON}`), 5_000, "the GET of an endless answer");
      const bytes = new Uint8Array(await answered.arrayBuffer());
      assert.equal(bytes.length, MAX_ICON_BYTES + 1, "one byte past the cap, which readIcon refuses");
      await within(
        (async () => {
          while (closedAt === null) await new Promise((resolve) => setTimeout(resolve, 10));
        })(),
        5_000,
        "the connection's end",
      );
      // What the server got out before the hang-up: the cap plus what the sockets' buffers hold, never an endless stream.
      assert.ok(written < MAX_ICON_BYTES + 16 * 1024 * 1024, `${written} bytes written`);
      await assert.rejects(readIcon(scratchPaths(), ICON, { fetchImpl: toLocal(endless.origin) }), /too large/);
    } finally {
      await endless.close();
    }
  });

  it("an answer cut off mid-body is no icon: nothing cached, the next look asks again", async () => {
    const cut = await localServer((_request, response) => {
      response.writeHead(200, { "content-type": "image/png", "content-length": "1000" });
      response.write(Buffer.alloc(100, 1));
      setTimeout(() => response.socket.destroy(), 20);
    });
    try {
      await assert.rejects(within(iconFetch(`${cut.origin}/${ICON}`), 5_000, "the cut-off GET"));
      const paths = scratchPaths();
      for (let look = 1; look <= 2; look += 1) {
        await assert.rejects(within(readIcon(paths, ICON, { fetchImpl: toLocal(cut.origin) }), 5_000, `look ${look}`), /couldn't be fetched/);
        assert.equal(fs.existsSync(path.join(paths.executorDir, "icon-cache", ICON)), false, `nothing cached after look ${look}`);
      }
      assert.equal(cut.requests.length, 3, "each look asked again");
    } finally {
      await cut.close();
    }
  });

  it("refuses another scheme (file:, data:) before reading anything", async () => {
    for (const url of [`file://${path.join(os.tmpdir(), ICON)}`, "data:image/png;base64,iVBORw0KGgo="]) {
      await assert.rejects(iconFetch(url), (error) => error instanceof TypeError && /fetched over http\(s\), not (file|data):/.test(error.message), url);
    }
  });
});
