// For test/downloadTemp.test.mjs: one download into `<dir>/<64 a's>.<ext>` that sends one piece and
// then nothing more, in a process that stops on SIGTERM the way the supervisor does (supervisor.mjs
// shutdown/closeAll: process.exit with the download still pending, so its `finally` never runs).
//   node download-stop-child.mjs <executor|server> <dir>
// Says STREAMING (fs.writeSync: a pipe's stdout is asynchronous on macOS) once the piece is written.
import * as fs from "node:fs";
import * as path from "node:path";

import { downloadExecutorArchive } from "../../src/executorFetch.mjs";
import { downloadArchive } from "../../src/serverFetch.mjs";

const [which, dir] = process.argv.slice(2);
const SIZE = 4096;
const want = { url: "https://release.example/archive", name: "archive", sha256: "a".repeat(64), size: SIZE };
const fetchImpl = async () => {
  let sent = false;
  const body = new ReadableStream({
    pull(controller) {
      if (sent) return new Promise(() => {});
      sent = true;
      controller.enqueue(new Uint8Array(SIZE / 4));
    },
  });
  return new Response(body, { status: 200, headers: { "content-length": String(SIZE) } });
};
const onBytes = () => fs.writeSync(1, "STREAMING\n");
process.on("SIGTERM", () => process.exit(0));
setInterval(() => {}, 1000);
if (which === "executor") await downloadExecutorArchive(want, path.join(dir, `${want.sha256}.tgz`), { fetchImpl, onBytes });
else if (which === "server") await downloadArchive(want, path.join(dir, `${want.sha256}.tar.gz`), { fetchImpl, onProgress: ({ received }) => received > 0 && onBytes() });
else throw new Error(`unknown download ${which}`);
