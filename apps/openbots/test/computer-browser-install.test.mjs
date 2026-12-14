// Installing a Bot's browser (computer/browserInstall.mjs): T3's pin, kept equal to T3's own and to
// the driver; a verified download unpacked into T3's layout, where findHeadlessShell finds it; and
// every bad download (a wrong hash, a short file, a wrong size, an entry that escapes, a link, a
// bad CRC) refused with a plain sentence, leaving nothing installed.
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import * as zlib from "node:zlib";

import { findHeadlessShell, PLAYWRIGHT_VERSION } from "../src/computer/box.mjs";
import { BROWSER_FAILURES, BROWSER_PIN, BROWSER_PIN_DRIVER, BrowserInstallError, browserInstallRoot, browserPlatform, browserRelease, createBrowserInstaller, installBrowser, installBrowserForCli, installedBrowser, librariesSentence, missingLibraries, readZipDirectory } from "../src/computer/browserInstall.mjs";
import { REPO_ROOT } from "../src/paths.mjs";
import { setupBrowser } from "../src/setup.mjs";
import { scratchDir } from "./scratch.mjs";

/** Runnable by its owner, writable by no one else; group and other read and run follow the umask (0o755 under 022, 0o700 under 077). */
function assertRunnableNotWritable(mode) {
  assert.equal(mode & 0o700, 0o700);
  assert.equal(mode & 0o022, 0);
}

/**
 * A zip of `entries` ({ name, data?, mode?, method?, crc?, flags?, localName?, localMethod?, inside? }),
 * as Chrome for Testing's are laid out. `localName`/`localMethod`: what the entry's own header says
 * instead; `inside`: no header of its own, its directory record points into that entry's data.
 * `options.count`: the entry count the end record says; `options.after`: bytes after the end record.
 */
function zip(entries, { count = entries.length, after = Buffer.alloc(0) } = {}) {
  const locals = [];
  const centrals = [];
  const dataAt = new Map();
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, entry.nameEncoding ?? "utf8");
    const data = Buffer.from(entry.data ?? "");
    const method = entry.method ?? (data.length > 0 ? 8 : 0);
    const packed = method === 8 ? zlib.deflateRawSync(data) : data;
    const crc = entry.crc ?? zlib.crc32(data);
    const mode = entry.mode ?? (entry.name.endsWith("/") ? 0o040755 : 0o100644);
    let headerOffset = offset;
    if (entry.inside === undefined) {
      const localName = Buffer.from(entry.localName ?? entry.name, entry.nameEncoding ?? "utf8");
      locals.push(localHeader({ name: localName, method: entry.localMethod ?? method, crc, packed: packed.length, size: data.length, flags: entry.flags ?? 0 }), localName, packed);
      dataAt.set(entry.name, offset + 30 + localName.length);
      offset += 30 + localName.length + packed.length;
    } else headerOffset = dataAt.get(entry.inside);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x0314, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(entry.flags ?? 0, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE((mode << 16) >>> 0, 38);
    central.writeUInt32LE(headerOffset, 42);
    centrals.push(central, name);
  }
  const dir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end, after]);
}

/** A local file header. */
function localHeader({ name, method, crc, packed, size, flags = 0 }) {
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(flags, 6);
  local.writeUInt16LE(method, 8);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(packed, 18);
  local.writeUInt32LE(size, 22);
  local.writeUInt16LE(name.length, 26);
  return local;
}

const TOP = "chrome-headless-shell-linux64/";
const GOOD = [
  { name: TOP },
  { name: `${TOP}chrome-headless-shell`, data: "#!/bin/sh\necho browser\n", mode: 0o100755 },
  { name: `${TOP}locales/` },
  { name: `${TOP}locales/en-US.pak`, data: "x".repeat(5000) },
  { name: `${TOP}libEGL.so`, data: "elf", mode: 0o100775 },
];

function machine() {
  const root = fs.realpathSync(scratchDir("openbots-browser-install-"));
  return { paths: { root, t3Home: path.join(root, "t3home") }, root, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

/** A release for `archive` served by `fetchImpl`; `over` changes what the pin says or the server sends. */
function served(archive, { bytes = archive.length, sha256 = crypto.createHash("sha256").update(archive).digest("hex"), body = archive, headers = { "content-length": String(body.length) }, url = "https://storage.googleapis.com/chrome-for-testing-public/1.0.0.0/linux64/chrome-headless-shell-linux64.zip" } = {}) {
  const requests = [];
  const fetchImpl = async (address) => {
    requests.push(address);
    return new Response(body, { status: 200, headers });
  };
  return { release: { version: "1.0.0.0", platform: "linux64", url, bytes, sha256 }, fetchImpl, requests };
}

/** Nothing installed: no version folder, no temp folder, nothing next to the install root. */
function assertNothingInstalled(box) {
  const root = browserInstallRoot(box.paths, "linux64");
  const left = fs.existsSync(root) ? fs.readdirSync(root) : [];
  assert.deepEqual(left, [], `left behind: ${left.join(", ")}`);
  assert.equal(installedBrowser(box.paths, { version: "1.0.0.0", platform: "linux64" }), null);
  assert.equal(fs.existsSync(path.join(box.paths.t3Home, "tools", "chrome-headless-shell", "evil")), false);
  assert.equal(fs.existsSync(path.join(box.root, "evil")), false);
}

async function refused(box, setup, reason) {
  const error = await installBrowser({ paths: box.paths, ...setup, stallMs: 5000 }).then(
    () => null,
    (caught) => caught,
  );
  assert.ok(error instanceof BrowserInstallError, `refused (${error})`);
  assert.equal(error.reason, reason, error.message);
  assert.equal(error.word, "BROWSER_INSTALL_FAILED");
  assert.match(error.message, /^[A-Z][^.]*[^ ]\.|nothing was installed/);
  assertNothingInstalled(box);
  return error;
}

describe("the browser pin", () => {
  it("is T3's own pin: the version, size and sha256 of each archive in its preview browser", () => {
    const source = fs.readFileSync(path.join(REPO_ROOT, "vendor", "t3code", "apps", "server", "src", "preview", "PreviewBrowser.ts"), "utf8");
    assert.equal(/export const VERSION = "([^"]+)"/.exec(source)?.[1], BROWSER_PIN.version, "T3 moved its browser: move BROWSER_PIN with it");
    for (const [platform, archive] of Object.entries(BROWSER_PIN.archives)) {
      const block = new RegExp(`"?${platform}"?: \\{\\s*bytes: ([\\d_]+),\\s*sha256: "([a-f0-9]{64})"`).exec(source);
      assert.ok(block, `T3 pins ${platform}`);
      assert.equal(Number(block[1].replaceAll("_", "")), archive.bytes, platform);
      assert.equal(block[2], archive.sha256, platform);
    }
  });
  it("moves with the browser's driver: a new playwright-core needs this pin checked again", () => {
    assert.equal(BROWSER_PIN_DRIVER, PLAYWRIGHT_VERSION, "playwright-core moved: check T3's browser pin against it, then move BROWSER_PIN_DRIVER");
  });
  it("has an archive for the four computers OpenBots runs on, from Chrome for Testing over https", () => {
    for (const [platform, arch, chrome] of [["linux", "x64", "linux64"], ["linux", "arm64", "linux-arm64"], ["darwin", "arm64", "mac-arm64"], ["darwin", "x64", "mac-x64"]]) {
      assert.equal(browserPlatform({ platform, arch }), chrome);
      const release = browserRelease({ platform, arch });
      assert.equal(release.url, `https://storage.googleapis.com/chrome-for-testing-public/${BROWSER_PIN.version}/${chrome}/chrome-headless-shell-${chrome}.zip`);
      assert.match(release.sha256, /^[a-f0-9]{64}$/);
    }
    assert.equal(browserRelease({ platform: "win32", arch: "x64" }), null);
    assert.equal(browserRelease({ platform: "linux", arch: "ia32" }), null);
  });
});

describe("installBrowser", () => {
  it("downloads, checks, unpacks into T3's layout, and findHeadlessShell finds it first", async () => {
    const box = machine();
    try {
      const { release, fetchImpl, requests } = served(zip(GOOD));
      const phases = [];
      const result = await installBrowser({ paths: box.paths, release, fetchImpl, onProgress: (progress) => phases.push(progress.phase) });
      assert.deepEqual(requests, [release.url], "one request, the pinned address");
      assert.equal(result.already, false);
      const dir = path.join(box.paths.t3Home, "tools", "chrome-headless-shell", "linux64", "1.0.0.0");
      assert.equal(result.path, path.join(dir, "chrome-headless-shell"));
      assert.equal(fs.readFileSync(path.join(dir, "locales", "en-US.pak"), "utf8"), "x".repeat(5000));
      assertRunnableNotWritable(fs.statSync(result.path).mode);
      assertRunnableNotWritable(fs.statSync(path.join(dir, "libEGL.so")).mode);
      assert.equal(phases[0], "downloading");
      assert.equal(phases.at(-1), "unpacking");
      assert.deepEqual(fs.readdirSync(path.dirname(dir)), ["1.0.0.0"], "no temp folder left");
      const empty = path.join(box.root, "empty-cache");
      fs.mkdirSync(empty);
      const found = findHeadlessShell(box.paths, { env: { PLAYWRIGHT_BROWSERS_PATH: empty }, home: box.root, platform: "linux", arch: "x64" });
      assert.equal(found.executable, result.path);
      // Again: nothing is fetched.
      const again = await installBrowser({ paths: box.paths, release, fetchImpl });
      assert.equal(again.already, true);
      assert.equal(requests.length, 1);
    } finally {
      box.cleanup();
    }
  });

  it("one placed meanwhile by another install is kept, not replaced", async () => {
    const box = machine();
    try {
      const { release, fetchImpl } = served(zip(GOOD));
      const dir = path.join(browserInstallRoot(box.paths, "linux64"), "1.0.0.0");
      // The other install lands while this one downloads.
      const racing = async (...args) => {
        const response = await fetchImpl(...args);
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, "chrome-headless-shell"), "theirs", { mode: 0o755 });
        return response;
      };
      const result = await installBrowser({ paths: box.paths, release, fetchImpl: racing });
      assert.equal(result.already, true);
      assert.equal(fs.readFileSync(result.path, "utf8"), "theirs");
      assert.deepEqual(fs.readdirSync(path.dirname(dir)), ["1.0.0.0"], "no temp folder left");
    } finally {
      box.cleanup();
    }
  });

  it("a wrong sha256 is refused before anything is unpacked", async () => {
    const box = machine();
    try {
      const archive = zip(GOOD);
      const error = await refused(box, served(archive, { sha256: "0".repeat(64) }), "checksum");
      assert.match(error.message, /^The download didn't match the browser OpenBots expects, so nothing was installed\./);
    } finally {
      box.cleanup();
    }
  });

  it("a short download is refused", async () => {
    const box = machine();
    try {
      const archive = zip(GOOD);
      await refused(box, served(archive, { body: archive.subarray(0, archive.length - 100), headers: {} }), "checksum");
    } finally {
      box.cleanup();
    }
  });

  it("a size the server announces that isn't the pin's is refused before the body is read", async () => {
    const box = machine();
    try {
      const archive = zip(GOOD);
      await refused(box, served(archive, { headers: { "content-length": String(archive.length + 1) } }), "checksum");
    } finally {
      box.cleanup();
    }
  });

  it("a longer download is refused as soon as it passes the pin's size", async () => {
    const box = machine();
    try {
      const archive = zip(GOOD);
      await refused(box, served(archive, { body: Buffer.concat([archive, Buffer.alloc(10)]), headers: {} }), "checksum");
    } finally {
      box.cleanup();
    }
  });

  for (const [what, entries] of [
    ["an entry that climbs out with ..", [...GOOD, { name: `${TOP}../evil`, data: "x" }]],
    ["an entry that climbs out of the version folder", [...GOOD, { name: `${TOP}locales/../../evil`, data: "x" }]],
    ["an entry outside the archive's one folder", [...GOOD, { name: "evil", data: "x" }]],
    ["an absolute name", [...GOOD, { name: `/${TOP}evil`, data: "x" }]],
    ["a link", [...GOOD, { name: `${TOP}evil`, data: "/etc/passwd", mode: 0o120777 }]],
    ["a device", [...GOOD, { name: `${TOP}evil`, mode: 0o020644 }]],
    ["a backslash path", [...GOOD, { name: `${TOP}..\\evil`, data: "x" }]],
    ["a name twice", [...GOOD, { name: `${TOP}libEGL.so`, data: "again" }]],
    ["no browser in it", GOOD.filter((entry) => !entry.name.endsWith("chrome-headless-shell"))],
    ["a CRC that differs", [...GOOD, { name: `${TOP}other.pak`, data: "abc", crc: 1 }]],
  ]) {
    it(`a verified archive with ${what} is refused, and nothing is installed`, async () => {
      const box = machine();
      try {
        const error = await refused(box, served(zip(entries)), "archive");
        assert.match(error.message, /^The download had something in it that isn't the browser, so nothing was installed\./);
      } finally {
        box.cleanup();
      }
    });
  }

  const innerName = `${TOP}inner.pak`;
  const innerData = Buffer.from("y".repeat(100));
  const innerLocal = Buffer.concat([localHeader({ name: Buffer.from(innerName), method: 0, crc: zlib.crc32(innerData), packed: innerData.length, size: innerData.length }), Buffer.from(innerName), innerData]);
  for (const [what, archive] of [
    ["an entry whose own header names another path", zip([...GOOD, { name: `${TOP}ok.pak`, data: "x", localName: `${TOP}../../evil` }])],
    ["an entry whose own header says it is packed another way", zip([...GOOD, { name: `${TOP}ok.pak`, data: "x".repeat(300), localMethod: 0 }])],
    ["two entries that share their bytes (an overlapping archive)", zip([...GOOD, { name: `${TOP}outer.pak`, data: innerLocal, method: 0 }, { name: innerName, data: innerData, method: 0, inside: `${TOP}outer.pak` }])],
    ["bytes after the directory's end", zip(GOOD, { after: Buffer.from("trailing") })],
    ["a directory with more entries than its end record counts", zip(GOOD, { count: GOOD.length - 1 })],
    ["a name that isn't UTF-8 and doesn't say what it is", zip([...GOOD, { name: `${TOP}café.pak`, nameEncoding: "latin1", data: "x" }])],
    ["an entry that inflates past the size it declares", (() => {
      const archive = zip([...GOOD, { name: `${TOP}bomb.pak`, data: "z".repeat(1024 * 1024) }]);
      // The directory says 10 bytes; the data inflates to 1 MB.
      const at = archive.lastIndexOf(Buffer.from(`${TOP}bomb.pak`)) - 46 + 24;
      archive.writeUInt32LE(10, at);
      return archive;
    })()],
  ]) {
    it(`a verified archive with ${what} is refused, and nothing is installed`, async () => {
      const box = machine();
      try {
        await refused(box, served(archive), "archive");
      } finally {
        box.cleanup();
      }
    });
  }

  it("a UTF-8 name that says it is UTF-8 is unpacked as named", async () => {
    const box = machine();
    try {
      const result = await installBrowser({ paths: box.paths, ...served(zip([...GOOD, { name: `${TOP}café.pak`, data: "x", flags: 0x800 }])), stallMs: 5000 });
      assert.equal(fs.readFileSync(path.join(path.dirname(result.path), "café.pak"), "utf8"), "x");
    } finally {
      box.cleanup();
    }
  });

  /** `served` with the archive at `routes`' end: each address a redirect (`{ location }`) or the archive; fetch follows redirects itself only when asked to. */
  function redirected(archive, routes) {
    const setup = served(archive);
    const requests = [];
    const answer = (url) => (routes[url] === undefined ? new Response(archive, { headers: { "content-length": String(archive.length) } }) : new Response("", { status: 302, headers: { location: routes[url] } }));
    setup.fetchImpl = async (url, { redirect = "follow" } = {}) => {
      let at = url;
      for (let hops = 0; hops <= 20; hops += 1) {
        requests.push(at);
        const response = answer(at);
        if (redirect !== "follow" || response.status !== 302) {
          Object.defineProperty(response, "url", { value: at });
          return response;
        }
        at = new URL(response.headers.get("location"), at).href;
      }
      throw new TypeError("fetch failed");
    };
    return { setup, requests };
  }

  it("a redirect is followed on the archive's own host over https, each one checked before it is followed", async () => {
    const box = machine();
    try {
      const archive = zip(GOOD);
      const { setup } = redirected(archive, { [served(archive).release.url]: "/chrome-for-testing-public/moved.zip" });
      assert.equal((await installBrowser({ paths: box.paths, ...setup, stallMs: 5000 })).already, false);
    } finally {
      box.cleanup();
    }
  });

  it("a redirect through http, to another host or past five is refused, and nothing is asked of that address", async () => {
    const archive = zip(GOOD);
    const url = served(archive).release.url;
    const chain = Object.fromEntries(Array.from({ length: 6 }, (_, hop) => [`${url}${"-".repeat(hop)}`, `${url}${"-".repeat(hop + 1)}`]));
    for (const routes of [
      { [url]: url.replace("https:", "http:"), [url.replace("https:", "http:")]: `${url}-again` },
      { [url]: "https://storage.googleapis.com.evil.example/x.zip" },
      { [url]: "https://mirror.example/x.zip" },
      { [url]: "file:///etc/passwd" },
      chain,
    ]) {
      const box = machine();
      try {
        const { setup, requests } = redirected(archive, routes);
        await refused(box, setup, "network");
        assert.deepEqual(requests.filter((address) => !address.startsWith("https://storage.googleapis.com/")), [], "nothing asked of another address");
      } finally {
        box.cleanup();
      }
    }
  });

  it("an install folder that is a link is refused; one others can write to is made theirs no longer", async () => {
    const box = machine();
    try {
      const root = browserInstallRoot(box.paths, "linux64");
      const elsewhere = path.join(box.root, "elsewhere");
      fs.mkdirSync(elsewhere, { mode: 0o777 });
      fs.mkdirSync(path.dirname(root), { recursive: true });
      fs.symlinkSync(elsewhere, root);
      const error = await installBrowser({ paths: box.paths, ...served(zip(GOOD)), stallMs: 5000 }).then(() => null, (caught) => caught);
      assert.ok(error instanceof BrowserInstallError && error.reason === "disk", String(error));
      assert.deepEqual(fs.readdirSync(elsewhere), [], "nothing written through the link");
      fs.unlinkSync(root);
      fs.mkdirSync(root);
      fs.chmodSync(root, 0o777);
      await installBrowser({ paths: box.paths, ...served(zip(GOOD)), stallMs: 5000 });
      assert.equal(fs.statSync(root).mode & 0o022, 0);
    } finally {
      box.cleanup();
    }
  });

  it("only https: another address is refused before any request", async () => {
    const box = machine();
    try {
      const setup = served(zip(GOOD), { url: "http://storage.googleapis.com/x.zip" });
      await refused(box, setup, "network");
      assert.deepEqual(setup.requests, []);
    } finally {
      box.cleanup();
    }
  });

  it("a network failure says so; a platform with no build says so", async () => {
    const box = machine();
    try {
      const { release } = served(zip(GOOD));
      await refused(box, { release, fetchImpl: async () => Promise.reject(new TypeError("fetch failed", { cause: { code: "ENOTFOUND" } })) }, "network");
      await refused(box, { release: null }, "platform");
    } finally {
      box.cleanup();
    }
  });

  it("reads the directory of the pinned archives' shape (deflate and stored, no zip64)", () => {
    const box = machine();
    try {
      const file = path.join(box.root, "a.zip");
      fs.writeFileSync(file, zip(GOOD));
      assert.deepEqual(readZipDirectory(file).map((entry) => [entry.name, entry.method]), GOOD.map((entry) => [entry.name, entry.data ? 8 : 0]));
      fs.writeFileSync(file, "not a zip");
      assert.throws(() => readZipDirectory(file), BrowserInstallError);
    } finally {
      box.cleanup();
    }
  });
});

describe("the browser installer (one at a time, its state for the app)", () => {
  it("goes downloading → ready, and a start while one runs joins it", async () => {
    const box = machine();
    try {
      const { release, fetchImpl, requests } = served(zip(GOOD));
      let ready = 0;
      const installer = createBrowserInstaller({ paths: box.paths, release, fetchImpl, onReady: () => (ready += 1) });
      assert.equal(installer.state().phase, "idle");
      assert.equal(installer.state().totalBytes, release.bytes);
      assert.equal(installer.start().phase, "downloading");
      installer.start();
      await installer.settled();
      assert.equal(installer.state().phase, "ready");
      assert.equal(ready, 1);
      assert.equal(requests.length, 1);
    } finally {
      box.cleanup();
    }
  });

  it("a failure is one sentence and one next step, and Try again starts over", async () => {
    const box = machine();
    try {
      const good = served(zip(GOOD));
      let fetchImpl = served(zip(GOOD), { sha256: "0".repeat(64) }).fetchImpl;
      const installer = createBrowserInstaller({ paths: box.paths, release: { ...good.release, sha256: good.release.sha256 }, fetchImpl: (...args) => fetchImpl(...args) });
      fetchImpl = async () => new Response(Buffer.alloc(3), { status: 200 });
      installer.start();
      await installer.settled();
      assert.deepEqual(installer.state().failure, { reason: "checksum", ...BROWSER_FAILURES.checksum });
      assert.equal(installer.state().phase, "failed");
      fetchImpl = good.fetchImpl;
      installer.start();
      assert.equal(installer.state().failure, null);
      await installer.settled();
      assert.equal(installer.state().phase, "ready");
    } finally {
      box.cleanup();
    }
  });
});

describe("openbots tools install's browser step", () => {
  it("says what it fetches and how big before it does, then that it is in place; again, that it is there", async () => {
    const box = machine();
    const code = process.exitCode;
    try {
      const { release, fetchImpl } = served(zip(GOOD));
      const lines = [];
      const say = (line) => lines.push(line);
      await installBrowserForCli(box.paths, { say, release: { ...release, bytes: release.bytes }, install: (options) => installBrowser({ ...options, fetchImpl }), libraries: () => [] });
      assert.deepEqual(lines, [`browser for Bots: downloading 0 MB from storage.googleapis.com…`, "browser for Bots: installed 1.0.0.0 (checked against its pinned size and sha256)"]);
      lines.length = 0;
      await installBrowserForCli(box.paths, { say, release, libraries: () => [] });
      assert.deepEqual(lines, ["browser for Bots: installed already (1.0.0.0)"]);
      assert.equal(process.exitCode, code);
    } finally {
      process.exitCode = code;
      box.cleanup();
    }
  });
  it("says which libraries a fresh Ubuntu lacks for the browser, and the apt line that brings them", async () => {
    const box = machine();
    try {
      const { release, fetchImpl } = served(zip(GOOD));
      const lines = [];
      const asked = [];
      const libraries = (file) => {
        asked.push(file);
        return ["libnspr4.so", "libnss3.so", "libnssutil3.so", "libasound.so.2"];
      };
      await installBrowserForCli(box.paths, { say: (line) => lines.push(line), release, install: (options) => installBrowser({ ...options, fetchImpl }), libraries });
      assert.equal(lines.at(-1), "browser for Bots: it needs libraries this computer doesn't have (libnspr4.so, libnss3.so, libnssutil3.so, libasound.so.2), so it can't start yet: on Debian or Ubuntu, sudo apt install libnss3 libasound2t64 (libasound2 on older releases)");
      assert.deepEqual(asked, [installedBrowser(box.paths, release)]);
    } finally {
      box.cleanup();
    }
  });
  it("reads ldd's not-found lines, and nothing from a file ldd can't read", () => {
    const run = () => ({ status: 0, stdout: "\tlinux-vdso.so.1 (0x00007ffd)\n\tlibnspr4.so => not found\n\tlibdl.so.2 => /lib/x86_64-linux-gnu/libdl.so.2 (0x0000)\n\tlibasound.so.2 => not found\n" });
    assert.deepEqual(missingLibraries("/x/chrome-headless-shell", { run }), ["libnspr4.so", "libasound.so.2"]);
    assert.deepEqual(missingLibraries("/x", { run: () => ({ status: 1, stdout: "\tnot a dynamic executable\n" }) }), []);
    assert.match(librariesSentence(["libfoo.so.1"]), /\(libfoo\.so\.1\), so it can't start yet: install them with your system's package manager$/);
  });
  it("a refused download is the failure's sentence and next step, and exit 1", async () => {
    const box = machine();
    const code = process.exitCode;
    try {
      const { release, fetchImpl } = served(zip(GOOD), { sha256: "0".repeat(64) });
      const lines = [];
      await installBrowserForCli(box.paths, { say: (line) => lines.push(line), release, install: (options) => installBrowser({ ...options, fetchImpl }) });
      assert.equal(lines[1], `browser for Bots: ${BROWSER_FAILURES.checksum.message} ${BROWSER_FAILURES.checksum.next}`);
      assert.equal(process.exitCode, 1);
      assertNothingInstalled(box);
    } finally {
      process.exitCode = code;
      box.cleanup();
    }
  });
});

describe("openbots setup's browser row", () => {
  const release = { version: "1.0.0.0", platform: "linux64", url: "https://storage.googleapis.com/x.zip", bytes: 132_091_593, sha256: "0".repeat(64) };
  const base = { runsHere: true, hasBrowser: () => false, computerOn: () => false, release, installBrowser: async () => assert.fail("no download") };
  it("says nothing where there is no computer or a browser is already here", async () => {
    assert.equal(await setupBrowser({}, { ...base, runsHere: false }), null);
    assert.equal(await setupBrowser({}, { ...base, hasBrowser: () => true }), null);
  });
  it("no Bot's computer is on: no download, one line for the full report with what it would fetch and its size", async () => {
    assert.deepEqual(await setupBrowser({}, base), { mark: "-", text: "not on this computer yet: the Computer tab installs it when a Bot needs one (a 132 MB download)" });
    assert.equal((await setupBrowser({}, { ...base, computerOn: () => true, check: true })).mark, "-", "--check downloads nothing");
  });
  it("a Bot's computer is on: it fetches it, with a live line, and says so", async () => {
    const live = [];
    let asked = null;
    const row = await setupBrowser({ t3Home: "/x" }, { ...base, computerOn: () => true, live: (label, text) => live.push(`${label}: ${text}`), installBrowser: async (options) => {
      asked = options;
      options.onProgress({ phase: "downloading", receivedBytes: 66_000_000, totalBytes: 132_091_593 });
      options.onProgress({ phase: "unpacking", receivedBytes: 132_091_593, totalBytes: 132_091_593 });
      return { version: "1.0.0.0" };
    } });
    assert.deepEqual(row, { mark: "✓", text: "downloaded (132 MB) for the Bots' computers", changed: true });
    assert.equal(asked.release, release);
    assert.deepEqual(live, ["Browser: downloading 132 MB", "Browser: downloading 66 of 132 MB", "Browser: getting it ready"]);
  });
  it("a refused download is a row that needs you, in the failure's words", async () => {
    const row = await setupBrowser({}, { ...base, computerOn: () => true, installBrowser: async () => Promise.reject(new BrowserInstallError("checksum", "sha256 differs")) });
    assert.deepEqual(row, { mark: "!", text: `${BROWSER_FAILURES.checksum.message} ${BROWSER_FAILURES.checksum.next}`, detail: `${BROWSER_FAILURES.checksum.message} (sha256 differs)` });
  });
});
