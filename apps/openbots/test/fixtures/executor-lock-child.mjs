// For test/executorLocks.test.mjs: a release served from disk (`releaseFetch`), and, run as a
// script, one OpenBots process getting Executor ready on a shared state dir:
//   node executor-lock-child.mjs <mode> <world.json>
//   turn-on        at START_AT: ensureExecutorRuntime, then startSidecar; prints its result as JSON
//   ensure         ensureExecutorRuntime, streaming slowly; says STREAMING after the first chunk
//   hang-download  says STREAMING after the first chunk, then never sends the rest
//   hang-trial     downloads, then says CHECKING in the trial and blocks there
// Markers go out with fs.writeSync: a pipe's stdout is asynchronous on macOS, and a test SIGKILLs
// right after one.
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { controlPaths } from "../../src/control/config.mjs";
import { startSidecar } from "../../src/control/executorSidecar.mjs";
import { ensureExecutorRuntime } from "../../src/executorFetch.mjs";
import { resolveLayout } from "../../src/paths.mjs";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const say = (line) => fs.writeSync(1, `${line}\n`);

/** The state dir's paths, as every process of the test computes them. */
export const worldPaths = (world) => controlPaths(resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: world.state } }));

/**
 * The release from disk: SHA256SUMS, then the archive in 16 pieces `gapMs` apart. Each archive GET
 * appends this pid to `world.gets`. `mark`: say STREAMING after the first piece; `hang`: send no more.
 */
export function releaseFetch(world, { gapMs = 50, mark = false, hang = false } = {}) {
  return async (url) => {
    if (url.endsWith("/SHA256SUMS")) return new Response(fs.readFileSync(world.sums), { status: 200 });
    fs.appendFileSync(world.gets, `${process.pid}\n`);
    const archive = fs.readFileSync(world.archive);
    const piece = Math.ceil(archive.length / 16);
    let at = 0;
    const body = new ReadableStream({
      async pull(controller) {
        if (at > 0 && mark && at === piece) say("STREAMING");
        if (at > 0 && hang) return new Promise(() => {});
        if (at >= archive.length) return controller.close();
        if (at > 0) await sleep(gapMs);
        controller.enqueue(archive.subarray(at, at + piece));
        at += piece;
      },
    });
    return new Response(body, { status: 200, headers: { "content-length": String(archive.length) } });
  };
}

export const ensureOptions = (world, extra = {}) => ({ pin: world.pin, key: world.key, cache: world.cache, offline: null, fetchImpl: releaseFetch(world), ...extra });

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [mode, file] = process.argv.slice(2);
  const world = JSON.parse(fs.readFileSync(file, "utf8"));
  const paths = worldPaths(world);
  const startAt = Number(process.env.START_AT ?? 0);
  while (Date.now() < startAt) {
    // spin so every child reaches the lock within the same millisecond or two
  }
  if (mode === "turn-on") {
    const runtime = await ensureExecutorRuntime(paths, ensureOptions(world, { fetchImpl: releaseFetch(world, { gapMs: 60 }) }));
    const sidecar = await startSidecar(paths, { runtime, probe: async () => ({ reachable: true, error: null }) });
    say(JSON.stringify({ binary: runtime.binary, installed: runtime.installed, started: sidecar.started, pid: sidecar.pid }));
  } else if (mode === "ensure") {
    const runtime = await ensureExecutorRuntime(paths, ensureOptions(world, { fetchImpl: releaseFetch(world, { gapMs: 250, mark: true }) }));
    say(JSON.stringify({ binary: runtime.binary, installed: runtime.installed }));
  } else if (mode === "hang-download") {
    setInterval(() => {}, 1000);
    await ensureExecutorRuntime(paths, ensureOptions(world, { fetchImpl: releaseFetch(world, { mark: true, hang: true }) }));
  } else if (mode === "hang-trial") {
    await ensureExecutorRuntime(paths, ensureOptions(world, {
      trial: () => {
        say("CHECKING");
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60_000);
      },
    }));
  } else {
    throw new Error(`unknown mode ${mode}`);
  }
  process.exit(0);
}
