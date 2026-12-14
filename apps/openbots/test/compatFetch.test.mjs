import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as zlib from "node:zlib";
import { after, describe, it } from "node:test";

import { cacheDir, fetchGlibcRuntime, fetchHttps, fetchPatchelf, fetchPinned, GLIBC_RUNTIMES, glibcInCache, PATCHELF_WHEELS, patchelfInCache, parseAr, zipEntry } from "../src/compatFetch.mjs";
import { compatStep } from "../src/runtime.mjs";

/** Runnable by its owner, writable by no one else; group and other read and run follow the umask (0o755 under 022, 0o700 under 077). */
function assertRunnableNotWritable(mode) {
  assert.equal(mode & 0o700, 0o700);
  assert.equal(mode & 0o022, 0);
}

const sha256 = (buffer) => crypto.createHash("sha256").update(buffer).digest("hex");

/** An `ar` archive of `[name, Buffer]` members, as dpkg writes a .deb. */
function ar(members) {
  const parts = [Buffer.from("!<arch>\n", "latin1")];
  for (const [name, data] of members) {
    const header = `${`${name}/`.padEnd(16)}${"0".padEnd(12)}${"0".padEnd(6)}${"0".padEnd(6)}${"100644".padEnd(8)}${String(data.length).padEnd(10)}\`\n`;
    parts.push(Buffer.from(header, "latin1"), data, ...(data.length % 2 ? [Buffer.from("\n")] : []));
  }
  return Buffer.concat(parts);
}

/** A zip with one deflated entry, as a wheel holds it. */
function zip(name, data) {
  const compressed = zlib.deflateRawSync(data);
  const nameBuf = Buffer.from(name);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(compressed.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(nameBuf.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(compressed.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(nameBuf.length, 28);
  central.writeUInt32LE(0, 42);
  const centralAt = local.length + nameBuf.length + compressed.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + nameBuf.length, 12);
  end.writeUInt32LE(centralAt, 16);
  return Buffer.concat([local, nameBuf, compressed, central, nameBuf, end]);
}

const serve = (files) => async (url) => (files.has(url) ? { ok: true, status: 200, arrayBuffer: async () => files.get(url) } : { ok: false, status: 404 });

describe("the old-glibc runtime and patchelf, fetched by the launcher (fresh-install QA FI-07)", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-compat-"));
  after(() => fs.rmSync(root, { recursive: true, force: true }));

  it("pins every Debian package and wheel by sha256, for x64 and arm64", () => {
    for (const [arch, runtime] of Object.entries(GLIBC_RUNTIMES)) {
      assert.deepEqual(runtime.packages.map((pkg) => pkg.name), ["libc6", "libgcc-s1", "libstdc++6", "libatomic1"], arch);
      for (const pkg of runtime.packages) {
        assert.match(pkg.sha256, /^[0-9a-f]{64}$/);
        assert.match(pkg.sha1, /^[0-9a-f]{40}$/);
        assert.ok(pkg.path.endsWith(`_${arch === "x64" ? "amd64" : "arm64"}.deb`), pkg.path);
      }
      assert.match(PATCHELF_WHEELS[arch].sha256, /^[0-9a-f]{64}$/);
    }
    assert.equal(cacheDir({ OPEN_BOTS_CACHE_DIR: "/c" }), "/c");
    assert.equal(cacheDir({ XDG_CACHE_HOME: "/x" }), "/x/openbots");
    assert.equal(cacheDir({}, "/home/u"), "/home/u/.cache/openbots");
  });

  it("reads .deb and wheel archives", () => {
    const members = parseAr(ar([["debian-binary", Buffer.from("2.0\n")], ["data.tar.xz", Buffer.from("abc")]]));
    assert.deepEqual(members.map((member) => [member.name, member.data.toString()]), [["debian-binary", "2.0\n"], ["data.tar.xz", "abc"]]);
    assert.throws(() => parseAr(Buffer.from("nope")), /not an ar archive/);
    const binary = Buffer.from("\x7fELF patchelf ".repeat(100));
    assert.deepEqual(zipEntry(zip("patchelf-0.19.1.0.data/scripts/patchelf", binary), "patchelf-0.19.1.0.data/scripts/patchelf"), binary);
    assert.throws(() => zipEntry(zip("other", binary), "patchelf"), /not in the archive/);
  });

  it("uses a cached copy only when its hash matches, refuses bytes that don't, and falls back to the next mirror", async () => {
    const good = Buffer.from("the pinned bytes");
    const cached = path.join(root, "cache", "pkg.deb");
    const calls = [];
    const fetchImpl = async (url) => {
      calls.push(url);
      return url.includes("first") ? { ok: true, status: 200, arrayBuffer: async () => Buffer.from("tampered") } : { ok: true, status: 200, arrayBuffer: async () => good };
    };
    assert.deepEqual(await fetchPinned(["https://first/x", "https://second/x"], sha256(good), cached, { fetchImpl }), good);
    assert.deepEqual(calls, ["https://first/x", "https://second/x"]);
    assert.deepEqual(await fetchPinned(["https://first/x"], sha256(good), cached, { fetchImpl: async () => assert.fail("no download with a good cache") }), good);
    fs.writeFileSync(cached, "rotten");
    await assert.rejects(fetchPinned(["https://first/x"], sha256(good), cached, { fetchImpl }), /sha256 .* is not the pinned/);
  });

  it("downloads over https only, redirects included, and refuses a body past the cap", async () => {
    const good = Buffer.from("the pinned bytes");
    const redirect = (location) => new Response(null, { status: 302, headers: { location } });
    const asked = [];
    const hops = async (url, options) => {
      asked.push([url, options.redirect]);
      if (url === "https://mirror.invalid/a") return redirect("https://objects.invalid/a");
      if (url === "https://mirror.invalid/down") return redirect("http://objects.invalid/a");
      return new Response(good, { status: 200 });
    };
    assert.deepEqual(await fetchPinned(["https://mirror.invalid/a"], sha256(good), path.join(root, "cache", "redirected"), { fetchImpl: hops }), good);
    assert.deepEqual(asked, [["https://mirror.invalid/a", "manual"], ["https://objects.invalid/a", "manual"]]);
    await assert.rejects(fetchPinned(["https://mirror.invalid/down"], sha256(good), path.join(root, "cache", "down"), { fetchImpl: hops }), /redirects to http: \(https only\)/);
    await assert.rejects(fetchPinned(["http://mirror.invalid/a"], sha256(good), path.join(root, "cache", "plain"), { fetchImpl: hops }), /https only/);
    // The cap: by Content-Length before reading, and while streaming when there is none.
    const big = Buffer.alloc(64, 1);
    const declared = async () => new Response(big, { status: 200, headers: { "content-length": String(big.length) } });
    await assert.rejects(fetchHttps("https://mirror.invalid/big", { fetchImpl: declared, maxBytes: 32 }), /is 64 bytes, more than the 32 allowed/);
    const streamed = async () => new Response(new ReadableStream({ start(controller) { controller.enqueue(big.subarray(0, 20)); controller.enqueue(big.subarray(20)); controller.close(); } }), { status: 200 });
    await assert.rejects(fetchHttps("https://mirror.invalid/big", { fetchImpl: streamed, maxBytes: 32 }), /more than the 32 bytes allowed/);
    assert.equal((await fetchHttps("https://mirror.invalid/big", { fetchImpl: streamed, maxBytes: 64 })).buffer.length, 64);
    assert.equal((await fetchHttps("https://mirror.invalid/none", { fetchImpl: async () => new Response("no", { status: 404 }) })).buffer, null);
  });

  it("flattens the packages' shared libraries into the compat dir, symlinks kept, with what is in it", async () => {
    const files = new Map();
    const packages = [];
    for (const [name, tree] of [
      ["libc6", { "lib/x86_64-linux-gnu/ld-linux-x86-64.so.2": "loader", "lib/x86_64-linux-gnu/libc.so.6": "libc", "etc/ld.so.conf.d/x.conf": "skip", "usr/share/doc/libc6/copyright": "skip" }],
      ["libstdc++6", { "usr/lib/x86_64-linux-gnu/libstdc++.so.6.0.30": "stdc++" }],
    ]) {
      const dir = path.join(root, "pkg", name);
      for (const [rel, text] of Object.entries(tree)) {
        fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
        fs.writeFileSync(path.join(dir, rel), text);
      }
      if (name === "libstdc++6") fs.symlinkSync("libstdc++.so.6.0.30", path.join(dir, "usr/lib/x86_64-linux-gnu/libstdc++.so.6"));
      const tarball = path.join(root, "pkg", `${name}.tar.xz`);
      execFileSync("tar", ["-cJf", tarball, "-C", dir, "."]);
      const deb = ar([["debian-binary", Buffer.from("2.0\n")], ["control.tar.xz", Buffer.from("")], ["data.tar.xz", fs.readFileSync(tarball)]]);
      const pkgPath = `pool/main/x/${name}_1_amd64.deb`;
      files.set(`https://deb.debian.org/debian/${pkgPath}`, deb);
      packages.push({ name, version: "1", path: pkgPath, sha256: sha256(deb), sha1: "0".repeat(40) });
    }
    const target = path.join(root, "state", "compat", "glibc-bookworm-x64");
    await fetchGlibcRuntime(target, { cache: path.join(root, "cache2"), fetchImpl: serve(files), runtime: { triplet: "x86_64-linux-gnu", loader: "ld-linux-x86-64.so.2", packages } });
    assert.deepEqual(fs.readdirSync(target).sort(), ["ld-linux-x86-64.so.2", "libc.so.6", "libstdc++.so.6", "libstdc++.so.6.0.30", "openbots-compat.json"]);
    assert.equal(fs.readlinkSync(path.join(target, "libstdc++.so.6")), "libstdc++.so.6.0.30");
    assertRunnableNotWritable(fs.statSync(path.join(target, "ld-linux-x86-64.so.2")).mode);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(target, "openbots-compat.json"), "utf8")).packages.map((pkg) => pkg.name), ["libc6", "libstdc++6"]);
    // A package that is not what was pinned stops it before anything lands.
    const other = path.join(root, "state", "compat", "other");
    await assert.rejects(fetchGlibcRuntime(other, { cache: path.join(root, "cache3"), fetchImpl: serve(files), runtime: { triplet: "x86_64-linux-gnu", loader: "ld-linux-x86-64.so.2", packages: [{ ...packages[0], sha256: "0".repeat(64) }] } }), /is not the pinned/);
    assert.equal(fs.existsSync(other), false);
  });

  it("takes patchelf's static binary out of its wheel", async () => {
    const binary = Buffer.from("#!/bin/sh\necho patchelf\n");
    const wheel = zip("patchelf-0.19.1.0.data/scripts/patchelf", binary);
    const url = "https://files.pythonhosted.org/x/patchelf.whl";
    const bin = await fetchPatchelf(path.join(root, "state", "tools", "patchelf-0.19.1.0"), { cache: path.join(root, "cache4"), fetchImpl: serve(new Map([[url, wheel]])), wheel: { url, sha256: sha256(wheel) } });
    assert.deepEqual(fs.readFileSync(bin), binary);
    assertRunnableNotWritable(fs.statSync(bin).mode);
  });

  it("knows when the download cache already holds every pinned file, so the step says it installs from it (QA v0.6)", () => {
    const cache = path.join(root, "cache5");
    const deb = Buffer.from("deb bytes");
    const runtime = { packages: [{ path: "pool/main/g/glibc/libc6_2.36_amd64.deb", sha256: sha256(deb) }] };
    const wheelBytes = Buffer.from("wheel bytes");
    const wheel = { url: "https://files.pythonhosted.org/x/patchelf.whl", sha256: sha256(wheelBytes) };
    assert.equal(glibcInCache({ cache, runtime }), false);
    assert.equal(patchelfInCache({ cache, wheel }), false);
    fs.mkdirSync(path.join(cache, "debs"), { recursive: true });
    fs.mkdirSync(path.join(cache, "patchelf"), { recursive: true });
    fs.writeFileSync(path.join(cache, "debs", "libc6_2.36_amd64.deb"), "other bytes");
    fs.writeFileSync(path.join(cache, "patchelf", "patchelf.whl"), wheelBytes);
    assert.equal(glibcInCache({ cache, runtime }), false, "bytes that don't match the pin are no cached copy");
    assert.equal(patchelfInCache({ cache, wheel }), true);
    fs.writeFileSync(path.join(cache, "debs", "libc6_2.36_amd64.deb"), deb);
    assert.equal(glibcInCache({ cache, runtime }), true);
    assert.equal(compatStep("glibc 2.36 into /x", { cached: true, offline: false }), "installing glibc 2.36 into /x from the download cache (one-time, pinned by sha256)");
    assert.equal(compatStep("glibc 2.36 into /x", { cached: true, offline: true }), "installing glibc 2.36 into /x from the download cache (one-time, pinned by sha256)");
    assert.equal(compatStep("patchelf into /y", { cached: false, offline: false }), "fetching patchelf into /y (one-time, pinned by sha256)");
  });
});
