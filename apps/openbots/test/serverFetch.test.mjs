import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import { createRequire, syncBuiltinESMExports } from "node:module";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { cleanEnv } from "../src/env.mjs";
import { installServerRuntime, installedRuntime, probeEnv, pruneUnpinnedRuntimes, resolveT3, SERVER_ENV, serverRuntimeStatus } from "../src/runtime.mjs";
import {
  cachedArchive,
  checkArchiveFile,
  ensureServerArchive,
  privateServerCache,
  extractArchive,
  offlineArchive,
  parseSums,
  platformKey,
  serverArchivePin,
  serverBlockFromSums,
} from "../src/serverFetch.mjs";

// The setup hint is the checkout's here and the package's when package-e2e runs this suite packed.
// Every runtime here is the plain copy: the glibc-compat path has its own tests (and fetches).
process.env.OPEN_BOTS_GLIBC_COMPAT = "0";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-serverfetch-"));
after(() => fs.rmSync(scratch, { recursive: true, force: true }));
let counter = 0;
const fresh = (name) => {
  const dir = path.join(scratch, `${name}-${(counter += 1)}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};
/** A download cache as setup makes one: 0700 (a looser one is refused). */
const freshCache = () => {
  const dir = fresh("cache");
  fs.chmodSync(dir, 0o700);
  return dir;
};
const sha = (buffer) => crypto.createHash("sha256").update(buffer).digest("hex");

const TAG = "v0.1.1-nightly.20261019.3348";
const HOST = platformKey();

/** A stand-in release archive, as T3 publishes it: one top dir holding `t3`, client/, node_modules/. */
function fakeArchive({ tag = TAG, key = HOST, body = "" } = {}) {
  const work = fresh("archive");
  const top = path.join(work, `t3-${tag.slice(1)}-${key}`);
  fs.mkdirSync(path.join(top, "client"), { recursive: true });
  fs.mkdirSync(path.join(top, "node_modules", "dep"), { recursive: true });
  fs.writeFileSync(path.join(top, "client", "index.html"), "<html></html>");
  fs.writeFileSync(path.join(top, "node_modules", "dep", "index.js"), `// ${body}\n`);
  fs.writeFileSync(path.join(top, "t3"), `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "t3 ${tag}"; exit 0; fi\nsleep 30\n`, { mode: 0o755 });
  const file = path.join(work, `t3-${tag.slice(1)}-${key}.tar.gz`);
  const tar = spawnSync("tar", ["-czf", file, "-C", work, path.basename(top)], { encoding: "utf8" });
  assert.equal(tar.status, 0, tar.stderr);
  const bytes = fs.readFileSync(file);
  return { file, bytes, sha256: sha(bytes), size: bytes.length };
}

/** SHA256SUMS for `tag` with a line per platform (`archives`: key → sha256). */
const sumsText = (archives, tag = TAG) => `${Object.entries(archives).map(([key, sum]) => `${sum}  t3-${tag.slice(1)}-${key}.tar.gz`).join("\n")}\n`;

const OTHERS = { "linux-x64": "1".repeat(64), "linux-arm64": "2".repeat(64), "darwin-arm64": "3".repeat(64) };
/** A pin whose host archive is `archive` (with its size unless `size: false`). */
function pinFor(archive, { size = true } = {}) {
  const server = serverBlockFromSums(TAG, sumsText({ ...OTHERS, [HOST]: archive.sha256 }));
  if (size) server.archives[HOST].size = archive.size;
  return { tag: TAG, commit: "0".repeat(40), server };
}

/** A fetch that serves `routes` (url → { status, body, headers }) and records every call. */
function stubFetch(routes) {
  const calls = [];
  const impl = async (url) => {
    calls.push(url);
    const route = routes[url];
    if (!route) return new Response("not found", { status: 404 });
    return new Response(route.body ?? null, { status: route.status ?? 200, headers: route.headers ?? {} });
  };
  return { impl, calls };
}

const layoutAt = (root) => ({ root, runtimeDir: path.join(root, "runtime"), compatDir: path.join(root, "compat"), toolsDir: path.join(root, "tools"), dedicatedHome: false });

describe("the pin from SHA256SUMS", () => {
  it("records the file's own sha256 and every platform's line; darwin-x64 when the release has it", () => {
    const text = sumsText({ ...OTHERS, "win32-x64": "4".repeat(64) });
    const block = serverBlockFromSums(TAG, text);
    assert.equal(block.sumsSha256, sha(Buffer.from(text)));
    assert.deepEqual(Object.keys(block.archives), ["linux-x64", "linux-arm64", "darwin-arm64"]);
    assert.equal(block.archives["linux-arm64"].sha256, "2".repeat(64));
    const withIntel = serverBlockFromSums(TAG, sumsText({ ...OTHERS, "darwin-x64": "5".repeat(64) }));
    assert.equal(withIntel.archives["darwin-x64"].sha256, "5".repeat(64));
  });

  it("bad sums: a platform missing fails the bump, and so do malformed lines, a name twice or an empty file", () => {
    const { "linux-arm64": _, ...noArm } = OTHERS;
    assert.throws(() => serverBlockFromSums(TAG, sumsText(noArm)), /has no archive for linux-arm64/);
    assert.throws(() => serverBlockFromSums(TAG, sumsText({ "linux-x64": "1".repeat(64) })), /linux-arm64, darwin-arm64/);
    assert.throws(() => parseSums(`${"a".repeat(63)}  t3.tar.gz\n`), /line 1 isn't/);
    assert.throws(() => parseSums(`${"a".repeat(64)}  ../t3.tar.gz\n`), /line 1 isn't/);
    assert.throws(() => parseSums(`${"a".repeat(64)}  x.tar.gz\n${"b".repeat(64)}  x.tar.gz\n`), /lists x\.tar\.gz twice/);
    assert.throws(() => parseSums("\n\n"), /lists no files/);
    // A sums file for another release has none of this tag's names.
    assert.throws(() => serverBlockFromSums(TAG, sumsText(OTHERS, "v0.1.1-nightly.20261018.3335")), /has no archive for linux-x64, linux-arm64, darwin-arm64/);
    // sha256sum's binary-mode marker is fine.
    assert.equal(parseSums(`${"a".repeat(64)} *x.tar.gz\n`).get("x.tar.gz"), "a".repeat(64));
  });

  it("a tag or platform that could climb a URL or a path is refused on every path (security review LOW 1)", () => {
    const block = serverBlockFromSums(TAG, sumsText(OTHERS));
    for (const tag of ["v1/../../../../x", "v0.1.1-nightly../x", "../v0.1.1", "v0.1.1/x", 7]) {
      assert.throws(() => serverArchivePin({ tag, server: block }, "linux-x64"), /isn't a release tag/, String(tag));
    }
    assert.throws(() => serverArchivePin({ tag: TAG, server: { archives: { "../x": { sha256: "1".repeat(64) } } } }, "../x"), /isn't a platform/);
    assert.throws(() => serverBlockFromSums("v1/../../../../x", sumsText(OTHERS)), /isn't a release tag/);
    // The runtime's dir is only ever a direct child of <state>/runtime.
    const layout = layoutAt(fresh("state"));
    assert.throws(() => installedRuntime({ layout, version: "1/../../../../x", compat: false, glibc: null, sha256: "1".repeat(64) }), /isn't a server version/);
    assert.throws(() => resolveT3(layout, () => {}, { pin: { tag: "v1/../../../../x", server: block } }), /isn't a release tag/);
  });

  it("this platform's archive, or null for a pin from before the archives", () => {
    const pin = { tag: TAG, server: serverBlockFromSums(TAG, sumsText(OTHERS)) };
    const want = serverArchivePin(pin, "linux-x64");
    assert.equal(want.url, `https://github.com/pingdotgg/t3code/releases/download/${TAG}/t3-0.1.1-nightly.20261019.3348-linux-x64.tar.gz`);
    assert.equal(want.size, null);
    assert.equal(serverArchivePin({ tag: "v0.1.1-nightly.20261016.3190" }), null);
    assert.throws(() => serverArchivePin(pin, "win32-x64"), /no chat server for win32-x64 \(it pins linux-x64, linux-arm64, darwin-arm64\)/);
    assert.throws(() => serverArchivePin({ tag: TAG, server: { archives: { "linux-x64": { sha256: "nope" } } } }, "linux-x64"), /has no sha256/);
    assert.throws(() => serverArchivePin({ tag: TAG, server: { archives: { "linux-x64": { sha256: "1".repeat(64), size: -1 } } } }, "linux-x64"), /isn't a byte count/);
  });
});

describe("checking an archive", () => {
  const archive = fakeArchive();
  const want = serverArchivePin(pinFor(archive));

  it("wrong sha: another file of the right size is refused", () => {
    const other = path.join(fresh("other"), "x.tar.gz");
    fs.writeFileSync(other, Buffer.alloc(archive.size, 7));
    assert.throws(() => checkArchiveFile(other, want), /has sha256 [0-9a-f]{16}…, not the pinned/);
  });

  it("truncated archive: refused by its size before it is hashed, and by its sha256 without a size", () => {
    const cut = path.join(fresh("cut"), "x.tar.gz");
    fs.writeFileSync(cut, archive.bytes.subarray(0, archive.size - 100));
    assert.throws(() => checkArchiveFile(cut, want), new RegExp(`is ${archive.size - 100} bytes, the pinned .* is ${archive.size}: a truncated download`));
    assert.throws(() => checkArchiveFile(cut, { ...want, size: null }), /not the pinned/);
    // extractArchive checks first: tar never sees it.
    assert.throws(() => extractArchive(cut, want, fresh("stage")), /truncated/);
  });

  it("wrong size: a pin whose size disagrees refuses even the right bytes", () => {
    assert.throws(() => checkArchiveFile(archive.file, { ...want, size: archive.size + 1 }), /a truncated download or another file/);
    checkArchiveFile(archive.file, want);
  });

  it("unpacks the archive's top dir into a staging dir and refuses one without the executable", () => {
    const parent = fresh("stage");
    const dir = extractArchive(archive.file, want, parent);
    assert.deepEqual(fs.readdirSync(dir).sort(), ["client", "node_modules", "t3"]);
    assert.ok(path.basename(dir).startsWith(`.server-staging-${process.pid}-`), "its pid in the name, so another process's prune leaves it alone");
    const empty = fresh("empty");
    fs.mkdirSync(path.join(empty, "top", "client"), { recursive: true });
    const bad = path.join(empty, "bad.tar.gz");
    spawnSync("tar", ["-czf", bad, "-C", empty, "top"]);
    const badBytes = fs.readFileSync(bad);
    assert.throws(() => extractArchive(bad, { ...want, sha256: sha(badBytes), size: badBytes.length }, parent), /has no executable/);
    assert.equal(fs.readdirSync(parent).length, 1, "the failed staging dir is gone");
  });
});

describe("a tar that fails says why (#208: \"doesn't unpack: \" with nothing after it)", () => {
  const archive = fakeArchive({ body: "stopped mid-unpack" });
  const want = serverArchivePin(pinFor(archive));

  it("stopped by a signal, or exiting with nothing printed, the reason is still there", () => {
    const work = fresh("tar-stopped");
    const bin = path.join(work, "bin");
    fs.mkdirSync(bin);
    const savedPath = process.env.PATH;
    try {
      process.env.PATH = `${bin}${path.delimiter}${savedPath}`;
      fs.writeFileSync(path.join(bin, "tar"), "#!/bin/sh\nkill -TERM $$\n", { mode: 0o755 });
      assert.throws(() => extractArchive(archive.file, want, path.join(work, "stage")), /doesn't unpack: tar was stopped by SIGTERM before it finished$/);
      fs.writeFileSync(path.join(bin, "tar"), "#!/bin/sh\nexit 2\n", { mode: 0o755 });
      assert.throws(() => extractArchive(archive.file, want, path.join(work, "stage")), /doesn't unpack: tar exited 2 and printed nothing$/);
      assert.deepEqual(fs.readdirSync(path.join(work, "stage")), [], "no staging dir left");
    } finally {
      process.env.PATH = savedPath;
    }
  });
});

describe("the cache and the bytes tar reads (security review LOW 2)", () => {
  const archive = fakeArchive({ body: "the checked bytes" });
  const want = serverArchivePin(pinFor(archive));

  it("tar unpacks the fd that was hashed: a file swapped at the path after the check is not what lands", () => {
    const work = fresh("swap");
    const file = path.join(work, "a.tar.gz");
    fs.copyFileSync(archive.file, file);
    // Another archive (a marker inside) renamed over the path the moment the archive is opened.
    const other = fakeArchive({ body: "SWAPPED" });
    const cjsFs = createRequire(import.meta.url)("node:fs");
    const realOpen = cjsFs.openSync;
    let swapped = false;
    cjsFs.openSync = (target, ...rest) => {
      const fd = realOpen(target, ...rest);
      if (target === file && !swapped) {
        swapped = true;
        fs.copyFileSync(other.file, `${file}.new`);
        fs.renameSync(`${file}.new`, file);
      }
      return fd;
    };
    syncBuiltinESMExports();
    try {
      const dir = extractArchive(file, want, fresh("stage"));
      assert.ok(swapped);
      assert.match(fs.readFileSync(path.join(dir, "node_modules", "dep", "index.js"), "utf8"), /the checked bytes/);
    } finally {
      cjsFs.openSync = realOpen;
      syncBuiltinESMExports();
    }
  });

  it("refuses a cache dir or its server/ that is open to others, not a folder, or another user's; makes a missing one 0700", async () => {
    const open = fresh("cache-open");
    fs.chmodSync(open, 0o755);
    // Its own word and the one command that fixes it, never "run setup" (setup hits the same check).
    await assert.rejects(ensureServerArchive(want, { offline: archive.file, cache: open }), (error) => error.word === "CACHE_NOT_PRIVATE" && error.message.includes(`is open to others (mode 755)`) && error.message.includes(`run \`chmod 700 ${open}\``));
    const cache = freshCache();
    fs.mkdirSync(path.join(cache, "server"), { mode: 0o777 });
    fs.chmodSync(path.join(cache, "server"), 0o777);
    assert.throws(() => privateServerCache(cache), /server is open to others \(mode 777\)/);
    const linked = freshCache();
    fs.symlinkSync(fresh("elsewhere"), path.join(linked, "server"));
    assert.throws(() => privateServerCache(linked), /server isn't a folder/);
    const realUid = process.getuid;
    process.getuid = () => realUid.call(process) + 1;
    try {
      assert.throws(() => privateServerCache(freshCache()), /belongs to another user \(uid \d+\)/);
    } finally {
      process.getuid = realUid;
    }
    const made = path.join(fresh("parent"), "new-cache");
    privateServerCache(made);
    assert.equal(fs.statSync(made).mode & 0o777, 0o700);
    assert.equal(fs.statSync(path.join(made, "server")).mode & 0o777, 0o700);
    // resolveT3 refuses a cache that is open to others too (it would unpack from it), in one line.
    const layout = layoutAt(fresh("state"));
    assert.throws(() => resolveT3(layout, () => {}, { pin: pinFor(archive), cache: open }), /is open to others/);
  });
});

describe("ensureServerArchive", () => {
  const archive = fakeArchive({ body: "download" });
  const want = serverArchivePin(pinFor(archive));

  it("downloads once (https redirects followed), checks it whole, and keeps it in the cache by sha256", async () => {
    const cache = freshCache();
    const cdn = "https://release-assets.example/blob";
    const { impl, calls } = stubFetch({ [want.url]: { status: 302, headers: { location: cdn } }, [cdn]: { body: archive.bytes, headers: { "content-length": String(archive.size) } } });
    const file = await ensureServerArchive(want, { cache, fetchImpl: impl });
    assert.equal(file, cachedArchive(want, cache));
    assert.equal(sha(fs.readFileSync(file)), archive.sha256);
    assert.deepEqual(calls, [want.url, cdn]);
    await ensureServerArchive(want, { cache, fetchImpl: impl });
    assert.equal(calls.length, 2, "the cached copy is used, not downloaded again");
  });

  it("offline: one plain line, never Node's bare \"fetch failed\" (QA v0.6)", async () => {
    const cache = freshCache();
    const offline = async () => {
      throw Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("getaddrinfo ENOTFOUND github.com"), { code: "ENOTFOUND" }) });
    };
    await assert.rejects(ensureServerArchive(want, { cache, fetchImpl: offline }), (error) => {
      assert.equal(error.message, `couldn't reach ${new URL(want.url).host} (no network? ENOTFOUND)`);
      assert.equal(error.unreachable, true, "no answer: the network's");
      return true;
    });
    const slow = async () => {
      throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    };
    await assert.rejects(ensureServerArchive(want, { cache, fetchImpl: slow }), (error) => /didn't answer in \d+ s$/.test(error.message) && error.unreachable === true);
    // A connection that drops part way through the body is the network's too, and leaves nothing behind.
    const dropped = async () => {
      let sent = false;
      const body = new ReadableStream({
        pull(controller) {
          if (sent) return controller.error(Object.assign(new TypeError("terminated"), { cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }) }));
          sent = true;
          controller.enqueue(new Uint8Array(16));
        },
      });
      return new Response(body, { status: 200 });
    };
    await assert.rejects(ensureServerArchive(want, { cache, fetchImpl: dropped }), (error) => {
      assert.equal(error.message, `the download from ${new URL(want.url).host} stopped part way (UND_ERR_SOCKET)`);
      assert.equal(error.unreachable, true);
      return true;
    });
    assert.equal(fs.existsSync(cachedArchive(want, cache)), false, "no partial archive");
    assert.equal(fs.existsSync(cachedArchive(want, cache)), false);
  });

  it("wrong sha, truncated, oversized or a redirect to http: refused, and nothing is left in the cache", async () => {
    const cases = [
      [{ [want.url]: { body: Buffer.alloc(archive.size, 1) } }, /not the pinned/],
      [{ [want.url]: { body: archive.bytes.subarray(0, archive.size - 50) } }, /a truncated download/],
      [{ [want.url]: { body: Buffer.concat([archive.bytes, Buffer.alloc(10)]) } }, /more than the pinned/],
      [{ [want.url]: { body: archive.bytes, headers: { "content-length": String(archive.size * 2) } } }, /more than the pinned/],
      [{ [want.url]: { status: 302, headers: { location: "http://example.invalid/x" } } }, /https only/],
      [{}, /HTTP 404/],
    ];
    for (const [routes, error] of cases) {
      const cache = freshCache();
      await assert.rejects(ensureServerArchive(want, { cache, fetchImpl: stubFetch(routes).impl }), error);
      assert.deepEqual(fs.readdirSync(path.join(cache, "server")), [], `nothing cached after ${error}`);
    }
  });

  it("a damaged cache entry is removed and downloaded again", async () => {
    const cache = freshCache();
    fs.mkdirSync(path.join(cache, "server"), { mode: 0o700 });
    fs.writeFileSync(cachedArchive(want, cache), "half a download");
    const { impl, calls } = stubFetch({ [want.url]: { body: archive.bytes } });
    const said = [];
    await ensureServerArchive(want, { cache, fetchImpl: impl, log: (line) => said.push(line) });
    assert.equal(calls.length, 1);
    assert.match(said.join("\n"), /cached chat server archive is damaged/);
    assert.equal(sha(fs.readFileSync(cachedArchive(want, cache))), archive.sha256);
  });

  it("offline file: checked against the same pin and copied into the cache, never downloaded", async () => {
    const cache = freshCache();
    const { impl, calls } = stubFetch({});
    assert.equal(offlineArchive(null, { OPEN_BOTS_SERVER_ARCHIVE: archive.file }), archive.file);
    assert.equal(offlineArchive("rel.tgz", {}), path.resolve("rel.tgz"));
    assert.equal(offlineArchive(null, {}), null);
    const file = await ensureServerArchive(want, { offline: archive.file, cache, fetchImpl: impl });
    assert.equal(sha(fs.readFileSync(file)), archive.sha256);
    const wrong = fakeArchive({ body: "another build" });
    await assert.rejects(ensureServerArchive(want, { offline: wrong.file, cache: freshCache(), fetchImpl: impl }), /not the pinned|another file/);
    await assert.rejects(ensureServerArchive(want, { offline: path.join(scratch, "missing.tar.gz"), cache: freshCache(), fetchImpl: impl }), /no such file/);
    assert.deepEqual(calls, [], "an offline file is never downloaded around");
  });

  it("a temp file a killed download or copy left is removed once its writer is gone; a live writer's, however old, and other names stay", async () => {
    const cache = freshCache();
    const server = privateServerCache(cache);
    const at = (name) => path.join(server, name);
    const dead = spawn(process.execPath, ["-e", "0"]);
    await new Promise((resolve) => dead.once("exit", resolve));
    const live = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"]);
    try {
      const gone = `${want.sha256}.tar.gz.tmp-${dead.pid}-${Date.now()}`;
      const quiet = `${"c".repeat(64)}.tar.gz.tmp-${live.pid}-${Date.now() - 40 * 60_000}`;
      const others = [`${want.sha256}.tar.gz.tmp-${dead.pid}-1.part`, `notes.tar.gz.tmp-${dead.pid}-1`, `${want.sha256}.tgz.tmp-${dead.pid}-1`];
      for (const name of [gone, quiet, ...others]) fs.writeFileSync(at(name), "partial");
      const then = new Date(Date.now() - 40 * 60_000);
      fs.utimesSync(at(quiet), then, then);
      await ensureServerArchive(want, { offline: archive.file, cache });
      assert.equal(fs.existsSync(at(gone)), false, "a dead writer's temp is removed");
      assert.ok(fs.existsSync(at(quiet)), "a live writer's temp is kept, however long nothing wrote it");
      for (const name of others) assert.ok(fs.existsSync(at(name)), `${name} is not this cache's temp: kept`);
      assert.ok(fs.existsSync(cachedArchive(want, cache)));
    } finally {
      live.kill();
    }
  });
});

describe("the runtime from the archive", () => {
  const archive = fakeArchive({ body: "runtime" });
  const pin = pinFor(archive);
  const want = serverArchivePin(pin);
  const version = TAG.slice(1);

  /** resolveT3 with `fetch` replaced: any call fails the test. */
  function withoutNetwork(run) {
    const real = globalThis.fetch;
    const calls = [];
    globalThis.fetch = async (url) => {
      calls.push(String(url));
      throw new Error("no network in this test");
    };
    try {
      return { result: run(), calls };
    } finally {
      globalThis.fetch = real;
    }
  }

  it("no fetch from resolveT3: nothing installed and nothing cached is an error naming setup", () => {
    const layout = layoutAt(fresh("state"));
    const { calls } = withoutNetwork(() => assert.throws(() => resolveT3(layout, () => {}, { pin, cache: freshCache() }), new RegExp(`the chat server ${version.replaceAll(".", "\\.")} isn't installed for this OpenBots yet: (in a checkout run \`npm run setup\`|run \`openbots setup\`)`)));
    assert.deepEqual(calls, []);
    assert.equal(fs.existsSync(layout.runtimeDir) && fs.readdirSync(layout.runtimeDir).length > 0, false);
  });

  it("resolveT3 installs from the cached archive only (a new state dir), still without a download", async () => {
    const cache = freshCache();
    await ensureServerArchive(want, { offline: archive.file, cache });
    const layout = layoutAt(fresh("state"));
    const { result, calls } = withoutNetwork(() => resolveT3(layout, () => {}, { pin, cache }));
    assert.deepEqual(calls, []);
    assert.equal(result.version, version);
    // Every server OpenBots starts runs with T3's telemetry, its relay traces (a built-in Axiom
    // exporter, QA v0.6 P1) and OTLP off, whatever the shell exports.
    assert.equal(result.env.T3CODE_TELEMETRY_ENABLED, "false");
    assert.equal(result.env.T3CODE_RELAY_CLIENT_OTLP_TRACES_URL, "off", "not blank: a blank one falls back to the built-in exporter");
    assert.equal(result.env.T3CODE_OTEL_SDK_DISABLED, "true");
    const spawned = cleanEnv(result.env, { PATH: "/usr/bin", T3CODE_TELEMETRY_ENABLED: "true", T3CODE_POSTHOG_HOST: "https://elsewhere", T3CODE_OTLP_TRACES_URL: "http://127.0.0.1:4318", T3CODE_RELAY_CLIENT_OTLP_TRACES_URL: "https://elsewhere/v1/traces", T3CODE_OTEL_SDK_DISABLED: "false" });
    assert.equal(spawned.T3CODE_TELEMETRY_ENABLED, "false");
    assert.equal(spawned.T3CODE_RELAY_CLIENT_OTLP_TRACES_URL, "off");
    assert.equal(spawned.T3CODE_OTEL_SDK_DISABLED, "true");
    // The install probe (`t3 --version` on the new copy) runs with every switch too (privacy review L2).
    const probe = probeEnv("/x/runtime", { PATH: "/usr/bin", T3CODE_TELEMETRY_ENABLED: "true" }, "/home/u");
    assert.deepEqual(probe, { PATH: "/usr/bin", HOME: "/home/u", NODE_PATH: "/x/runtime/node_modules", ...SERVER_ENV });
    assert.equal(spawned.T3CODE_POSTHOG_HOST, undefined);
    assert.equal(spawned.T3CODE_OTLP_TRACES_URL, undefined);
    assert.equal(result.command, path.join(layout.runtimeDir, `t3-${version}-${process.platform}-${process.arch}`, "t3"));
    assert.match(spawnSync(result.command, ["--version"], { encoding: "utf8" }).stdout, /t3 v0\.1\.1-nightly/);
    assert.deepEqual(fs.readdirSync(layout.runtimeDir), [path.basename(path.dirname(result.command))], "no staging dir left");
    // A damaged cache with the runtime gone: an error naming setup, not a download.
    fs.rmSync(layout.runtimeDir, { recursive: true });
    fs.writeFileSync(cachedArchive(want, cache), archive.bytes.subarray(0, 100));
    const again = withoutNetwork(() => assert.throws(() => resolveT3(layout, () => {}, { pin, cache }), /a truncated download.*; (in a checkout run `npm run setup`|run `openbots setup`)/));
    assert.deepEqual(again.calls, []);
  });

  it("installServerRuntime: from an offline file, once; a bad file installs nothing; setup --check's status", async () => {
    const layout = layoutAt(fresh("state"));
    const cache = freshCache();
    assert.equal(serverRuntimeStatus(layout, { pin }).installed, false);
    const wrong = fakeArchive({ body: "not the pinned build" });
    await assert.rejects(installServerRuntime(layout, { pin, offline: wrong.file, cache }), /not the pinned|another file/);
    assert.equal(fs.existsSync(layout.runtimeDir), false);
    const first = await installServerRuntime(layout, { pin, offline: archive.file, cache });
    assert.equal(first.installed, true);
    assert.deepEqual(installedRuntime({ layout, version, compat: false, glibc: null, sha256: want.sha256 }), { dir: first.dir, binary: "t3" });
    const status = serverRuntimeStatus(layout, { pin });
    assert.equal(status.installed, true);
    assert.equal(status.dir, first.dir);
    const second = await installServerRuntime(layout, { pin, cache, fetchImpl: stubFetch({}).impl });
    assert.equal(second.installed, false);
    assert.equal(second.dir, first.dir);
    // A pin from before the archives (the npm package) can't be installed any more.
    await assert.rejects(installServerRuntime(layout, { pin: { tag: "v0.1.1-nightly.20261016.3190" } }), /pins no server release archive/);
    assert.throws(() => resolveT3(layout, () => {}, { pin: { tag: "v0.1.1-nightly.20261016.3190" } }), /pins no server release archive/);
  });

  it("pruneUnpinnedRuntimes keeps the pinned versions' runtimes (plain and glibc-compat) only", () => {
    const layout = layoutAt(fresh("state"));
    const key = (v, compat = "") => `t3-${v}-${process.platform}-${process.arch}${compat}`;
    for (const name of [key("1.0.0"), key("2.0.0", "-glibc-compat"), key("3.0.0"), `${key("3.0.0")}.tmp-1-2`, "unrelated"]) fs.mkdirSync(path.join(layout.runtimeDir, name), { recursive: true });
    assert.deepEqual(pruneUnpinnedRuntimes(layout, ["1.0.0", "2.0.0"]), [key("3.0.0")]);
    assert.deepEqual(fs.readdirSync(layout.runtimeDir).sort(), [key("1.0.0"), key("2.0.0", "-glibc-compat"), `${key("3.0.0")}.tmp-1-2`, "unrelated"].sort());
  });
});
