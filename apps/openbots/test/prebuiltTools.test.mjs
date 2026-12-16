import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { bwrapTrial, checkToolsBin, socatTrial, TOOLS_MANIFEST } from "../src/control/sandbox.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { BUILD_MANIFEST, BUNDLED_TOOLS_ROOT, bundledToolsDir, checkBuildManifest, fetchPrebuiltTools, parseToolsSource, PREBUILT_SANDBOX_TOOLS } from "../src/prebuiltTools.mjs";
import { ensureSandboxTools, systemToolsWork, toolsCommand, UNSUPPORTED } from "../src/toolsCli.mjs";
import { BWRAP_UNSHARE_STAND_IN, SOCAT_STAND_IN, unshareWorks, writeExecutable } from "./sandboxStandIns.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const sha256 = (buffer) => crypto.createHash("sha256").update(buffer).digest("hex");
const PASS = Object.freeze({ bwrap: () => null, socat: () => null });
/** Trials that pass only the test's own files: a host whose own bwrap and socat work must not change the answers. */
const ownOnly = (root, real = PASS) => ({ bwrap: (file, options) => (file.startsWith(root) ? real.bwrap(file, options) : "the host's, not the test's"), socat: (file, options) => (file.startsWith(root) ? real.socat(file, options) : "the host's, not the test's") });

/** A bundle as scripts/sandbox-tools/build.mjs writes it (bwrap, socat, the build manifest), and a pin for it. */
function makeBundle(dir, { bwrap = "#!/bin/sh\necho 'bubblewrap 9.9.9'\n", socat = "#!/bin/sh\necho 'socat version 9.9.9.9'\n", manifest = true } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "bwrap"), bwrap, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, "socat"), socat, { mode: 0o755 });
  const tools = { bwrap: { version: "bubblewrap 9.9.9", size: bwrap.length, sha256: sha256(Buffer.from(bwrap)) }, socat: { version: "socat version 9.9.9.9", size: socat.length, sha256: sha256(Buffer.from(socat)) } };
  if (manifest) fs.writeFileSync(path.join(dir, BUILD_MANIFEST), JSON.stringify({ schema: 1, tools, build: { commit: "abc123", image: "alpine@sha256:x", finishedAt: "2026-10-17T00:00:00Z", reproducible: "checked" } }));
  return { url: null, tools, sources: ["test 1 (sha256 x)"], builder: "alpine@sha256:x" };
}

describe("prebuilt sandbox tools: where they come from (parseToolsSource)", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-prebuilt-src-"));
  after(() => fs.rmSync(root, { recursive: true, force: true }));

  it("takes a directory (absolute or relative), a file:// URL of one, or an https:// URL", () => {
    assert.deepEqual(parseToolsSource(root), { kind: "dir", dir: root, label: root });
    assert.equal(parseToolsSource(path.basename(root), { cwd: path.dirname(root) }).dir, root);
    assert.equal(parseToolsSource(pathToFileURL(root).href).dir, root);
    const https = parseToolsSource("https://example.invalid/openbots/sandbox-tools/0.13.1");
    assert.equal(https.kind, "https");
    assert.equal(https.base.href, "https://example.invalid/openbots/sandbox-tools/0.13.1/");
  });

  it("refuses plain http, other schemes, credentials in the URL, and what is not a directory", () => {
    assert.throws(() => parseToolsSource("http://example.invalid/tools"), /plain http is refused/);
    assert.throws(() => parseToolsSource("ftp://example.invalid/tools"), /not a directory, a file:\/\/ URL or an https:\/\/ URL/);
    assert.throws(() => parseToolsSource("https://user:secret@example.invalid/tools"), /user name or password/);
    assert.throws(() => parseToolsSource(path.join(root, "missing")), /no such directory/);
    fs.writeFileSync(path.join(root, "a-file"), "x");
    assert.throws(() => parseToolsSource(path.join(root, "a-file")), /is not a directory/);
    assert.throws(() => parseToolsSource(""), /no source/);
  });
});

describe("prebuilt sandbox tools: only the pinned bytes are taken (fetchPrebuiltTools)", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-prebuilt-fetch-"));
  after(() => fs.rmSync(root, { recursive: true, force: true }));
  const work = () => fs.mkdtempSync(path.join(root, "work-"));

  it("copies a local bundle's binaries when each hashes to the pin, and reads its build manifest", async () => {
    const dir = path.join(root, "bundle");
    const pin = makeBundle(dir);
    const { files, manifest } = await fetchPrebuiltTools(parseToolsSource(dir), { pin, workDir: work() });
    for (const name of ["bwrap", "socat"]) assert.equal(sha256(fs.readFileSync(files[name])), pin.tools[name].sha256);
    assert.equal(manifest.build.commit, "abc123");
  });

  it("refuses a binary that is not the pinned build, naming the file, both hashes and `tools record`", async () => {
    const dir = path.join(root, "other");
    const pin = makeBundle(dir);
    fs.writeFileSync(path.join(dir, "socat"), "#!/bin/sh\necho swapped\n");
    await assert.rejects(fetchPrebuiltTools(parseToolsSource(dir), { pin, workDir: work() }), (error) => {
      assert.match(error.message, new RegExp(`${path.join(dir, "socat")} has sha256 [0-9a-f]{64}, not the ${pin.tools.socat.sha256}`));
      assert.match(error.message, /openbots tools record --socat <file>/);
      return true;
    });
  });

  it("refuses a bundle whose build manifest names other hashes, and takes one without a manifest", async () => {
    const dir = path.join(root, "manifest");
    const pin = makeBundle(dir);
    const wrong = JSON.parse(fs.readFileSync(path.join(dir, BUILD_MANIFEST), "utf8"));
    wrong.tools.bwrap.sha256 = "0".repeat(64);
    fs.writeFileSync(path.join(dir, BUILD_MANIFEST), JSON.stringify(wrong));
    await assert.rejects(fetchPrebuiltTools(parseToolsSource(dir), { pin, workDir: work() }), /sandbox-tools-build\.json names bwrap sha256 0{16}…, not this release's/);
    fs.rmSync(path.join(dir, BUILD_MANIFEST));
    assert.equal((await fetchPrebuiltTools(parseToolsSource(dir), { pin, workDir: work() })).manifest, null);
    assert.equal(checkBuildManifest(Buffer.from("{"), pin).problem.startsWith(`${BUILD_MANIFEST} is not JSON`), true);
  });

  it("downloads from an https:// URL through the sha256-pinned fetch, refuses other bytes, and an http redirect for the manifest", async () => {
    const dir = path.join(root, "served");
    const pin = makeBundle(dir);
    const served = new Map(["bwrap", "socat", BUILD_MANIFEST].map((name) => [`https://example.invalid/tools/${name}`, fs.readFileSync(path.join(dir, name))]));
    const asked = [];
    const fetchImpl = async (url, options) => {
      asked.push([String(url), options?.redirect]);
      const body = served.get(String(url));
      return body ? new Response(body, { status: 200 }) : new Response("missing", { status: 404 });
    };
    const cache = path.join(root, "cache");
    const got = await fetchPrebuiltTools(parseToolsSource("https://example.invalid/tools"), { pin, workDir: work(), fetchImpl, cache });
    assert.equal(sha256(fs.readFileSync(got.files.bwrap)), pin.tools.bwrap.sha256);
    assert.equal(got.manifest.build.image, "alpine@sha256:x");
    assert.deepEqual(asked.map(([url]) => url), [...served.keys()]);
    assert.equal(asked.at(-1)[1], "manual", "the unpinned manifest never follows a redirect blindly");

    served.set("https://example.invalid/tools2/bwrap", Buffer.from("other bytes"));
    await assert.rejects(fetchPrebuiltTools(parseToolsSource("https://example.invalid/tools2"), { pin, workDir: work(), fetchImpl, cache: path.join(root, "cache2") }), /is not the pinned/);

    const redirecting = async (url) => (String(url).endsWith(BUILD_MANIFEST) ? new Response(null, { status: 302, headers: { location: "http://example.invalid/m.json" } }) : fetchImpl(url));
    await assert.rejects(fetchPrebuiltTools(parseToolsSource("https://example.invalid/tools"), { pin, workDir: work(), fetchImpl: redirecting, cache }), /redirects to http: \(https only\)/);
  });
});

describe("prebuilt sandbox tools: when setup and `tools install` use them (ensureSandboxTools)", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-prebuilt-ensure-"));
  const layout = resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: path.join(root, "state") } });
  const toolsDir = path.join(root, "state", "tools");
  const bin = path.join(toolsDir, "bin");
  after(() => {
    if (fs.existsSync(bin)) fs.chmodSync(bin, 0o755);
    fs.rmSync(root, { recursive: true, force: true });
  });
  const bundle = path.join(root, "bundle");
  const pin = makeBundle(bundle);
  const pins = { [process.arch]: pin };
  // Downloads land in a scratch dir under `root`, so the trials (test files only) pass there too.
  // The Linux flow (macOS has nothing to install): its own platform, so it runs on a Mac too.
  const ensure = (options = {}) => ensureSandboxTools(layout, { pins, trials: ownOnly(root), tmpdir: root, platform: "linux", ...options });
  const recorded = () => fs.readFileSync(path.join(toolsDir, TOOLS_MANIFEST), "utf8");
  const recordOwn = async (name, bwrapVersionLine) => {
    const own = path.join(root, name);
    makeBundle(own, { bwrap: `#!/bin/sh\necho '${bwrapVersionLine}'\n` });
    const { recordTools } = await import("../src/toolsCli.mjs");
    recordTools(toolsDir, { bwrap: path.join(own, "bwrap"), socat: path.join(own, "socat") });
  };

  it("counts the system's own pair only when both pass their trials and its bwrap is 0.12.0 or newer", () => {
    const report = { system: { bwrap: "/usr/bin/bwrap", socat: "/usr/bin/socat" }, systemBwrapVersion: "bubblewrap 0.12.0" };
    assert.equal(systemToolsWork(report, PASS), true);
    assert.equal(systemToolsWork({ ...report, systemBwrapVersion: null }, PASS), true, "a version it can't read is left to the trial");
    assert.equal(systemToolsWork({ ...report, systemBwrapVersion: "bubblewrap 0.9.0" }, PASS), false);
    assert.equal(systemToolsWork(report, { ...PASS, bwrap: () => "fails" }), false);
    assert.equal(systemToolsWork({ system: { bwrap: null, socat: "/usr/bin/socat" } }, PASS), false);
  });

  it("needs a source only without a copy in the package and a download host, and has none for an unpinned architecture", async () => {
    assert.equal((await ensure({ bundled: null })).action, "needs-source");
    assert.equal((await ensure({ arch: "s390x" })).action, "unsupported");
    // An Intel Mac is x64 too: the build guide ("Linux x64 only"), never "no copy in the package".
    assert.equal((await ensure({ platform: "darwin", bundled: null })).action, "unsupported");
    assert.equal((await ensure({ platform: "darwin", from: bundle })).action, "unsupported");
    assert.equal(PREBUILT_SANDBOX_TOOLS.x64.url, null, "no public download host yet");
    assert.match(UNSUPPORTED("arm64", "linux"), /Linux x64 only, and this computer is linux arm64: build bubblewrap and socat once \(docs\/guide\/sandbox-without-root\.md\)/);
  });

  it("installs a local bundle: recorded as `tools record` does, with where it came from, then kept", async () => {
    const result = await ensure({ from: bundle, now: new Date("2026-10-17T00:00:00Z") });
    assert.equal(result.action, "installed");
    assert.deepEqual(checkToolsBin(bin), { dir: path.resolve(bin), problems: [] });
    const manifest = JSON.parse(recorded());
    assert.equal(manifest.bin.bwrap.sha256, pin.tools.bwrap.sha256);
    assert.equal(manifest.bin.bwrap.source, `OpenBots' prebuilt bwrap, from ${bundle}`);
    assert.deepEqual(manifest.prebuilt.pinned, { bwrap: pin.tools.bwrap.sha256, socat: pin.tools.socat.sha256 });
    assert.equal(manifest.prebuilt.build.commit, "abc123");
    for (const name of ["bwrap", "socat"]) assert.equal(fs.statSync(path.join(bin, name)).mode & 0o777, 0o555);
    // Run again (setup is idempotent): the same prebuilt tools are there and pass, nothing is fetched.
    assert.equal((await ensure({ from: path.join(root, "nowhere") })).action, "own-prebuilt");
    assert.deepEqual(fs.readdirSync(root).filter((name) => name.startsWith("openbots-prebuilt-tools-")), [], "the scratch dirs are gone");
  });

  it("keeps tools you recorded for setup (keepOwn), replaces them for `tools install`, and installs over working ones with force", async () => {
    await recordOwn("own", "bubblewrap 0.12.0");
    assert.equal((await ensure({ from: bundle })).action, "own");
    assert.equal((await ensure({ from: bundle, keepOwn: false })).action, "installed");
    assert.equal((await ensure({ from: bundle, force: true })).action, "installed");
  });

  it("looks at the recorded tools before the system's: they are first on the Bots' PATH", async () => {
    await recordOwn("own-first", "bubblewrap 0.12.0");
    // A system pair that works (the trials pass everything) does not stop `tools install` replacing the recorded tools.
    const everything = { bwrap: () => null, socat: () => null };
    const result = await ensure({ from: bundle, keepOwn: false, trials: everything, versionOf: () => "bubblewrap 0.13.1" });
    assert.equal(result.action, "installed");
    assert.equal(JSON.parse(recorded()).bin.bwrap.sha256, pin.tools.bwrap.sha256);
  });

  it("replaces a recorded bwrap older than 0.12.0 with the pinned prebuilt one, even for setup (keepOwn)", async () => {
    await recordOwn("old", "bubblewrap 0.11.0");
    const report = (await import("../src/toolsCli.mjs")).toolsReport(layout, { trials: ownOnly(root) });
    assert.match(report.own.outdated, /^Your sandbox tool has a known flaw; run `openbots tools install`/);
    const result = await ensure({ from: bundle });
    assert.equal(result.action, "installed");
    assert.equal(result.report.own.outdated ?? null, null);
    assert.equal(JSON.parse(recorded()).bin.bwrap.version, "bubblewrap 9.9.9");
  });

  it("tries the downloaded tools before overwriting anything: a failed trial changes nothing", async () => {
    await recordOwn("working", "bubblewrap 0.12.0");
    const before = recorded();
    const failsDownloads = { bwrap: (file) => (file.includes("openbots-prebuilt-tools-") ? "Creating new namespace failed" : null), socat: () => null };
    const result = await ensure({ from: bundle, keepOwn: false, trials: failsDownloads });
    assert.equal(result.action, "trial-failed");
    assert.equal(result.problem, "bwrap: Creating new namespace failed");
    assert.equal(recorded(), before);
  });

  it("puts the previous tools back when the installed ones fail in place", async () => {
    await recordOwn("previous", "bubblewrap 0.12.0");
    const before = recorded();
    const beforeBwrap = fs.readFileSync(path.join(bin, "bwrap"));
    // The prebuilt bwrap passes where it was downloaded, then fails in tools/bin.
    const pinnedBwrap = fs.readFileSync(path.join(bundle, "bwrap"));
    const failsInPlace = { bwrap: (file) => (file.startsWith(bin) && fs.readFileSync(file).equals(pinnedBwrap) ? "fails here" : null), socat: () => null };
    const result = await ensure({ from: bundle, keepOwn: false, trials: failsInPlace });
    assert.equal(result.action, "trial-failed");
    assert.equal(recorded(), before);
    assert.deepEqual(fs.readFileSync(path.join(bin, "bwrap")), beforeBwrap);
    assert.equal(fs.statSync(bin).mode & 0o777, 0o555);
    assert.deepEqual(checkToolsBin(bin), { dir: path.resolve(bin), problems: [] });
  });

  it("refuses a bundle that is not the pinned build and leaves the recorded tools as they were", async () => {
    const before = recorded();
    const other = path.join(root, "other");
    makeBundle(other, { socat: "#!/bin/sh\necho 'socat version 1.7.3.2'\n" });
    await assert.rejects(ensure({ from: other, force: true }), /not OpenBots' prebuilt socat/);
    assert.equal(recorded(), before);
  });
});

describe("openbots tools install runs the trials (a bwrap that sandboxes, a socat that relays)", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-prebuilt-cli-"));
  const layout = resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: path.join(root, "state") } });
  const bin = path.join(root, "state", "tools", "bin");
  after(() => {
    if (fs.existsSync(bin)) fs.chmodSync(bin, 0o755);
    fs.rmSync(root, { recursive: true, force: true });
  });
  const run = async (values, pins, bundled) => {
    const lines = [];
    const before = process.exitCode;
    process.exitCode = undefined;
    let died = null;
    await toolsCommand("install", values, layout, {
      say: (line) => lines.push(line),
      die: (message) => {
        died = message;
      },
      pins,
      ...(bundled !== undefined ? { bundled } : {}),
      trials: ownOnly(root, { bwrap: bwrapTrial, socat: socatTrial }),
      tmpdir: root,
      platform: "linux",
    });
    const code = process.exitCode;
    process.exitCode = before;
    return { text: lines.join("\n"), code, died };
  };

  it("says where to get them when this copy carries none", async () => {
    // The x64 pin under this machine's architecture: what is checked here is "no copy carried", not "no pin".
    const { died } = await run({}, { [process.arch]: PREBUILT_SANDBOX_TOOLS.x64 }, null);
    assert.match(died ?? "", /this copy of OpenBots doesn't carry its prebuilt sandbox tools: pass --from <dir \| file:\/\/ URL \| https:\/\/ URL>/);
  });

  it("installs pinned stand-ins that work and says the next start uses them", { skip: unshareWorks() ? false : "no unprivileged user namespaces for unshare here" }, async () => {
    const dir = path.join(root, "bundle");
    fs.mkdirSync(dir, { recursive: true });
    writeExecutable(path.join(dir, "bwrap"), BWRAP_UNSHARE_STAND_IN);
    writeExecutable(path.join(dir, "socat"), SOCAT_STAND_IN);
    const hash = (name) => sha256(fs.readFileSync(path.join(dir, name)));
    const pins = { [process.arch]: { url: null, tools: { bwrap: { version: "stand-in", sha256: hash("bwrap") }, socat: { version: "stand-in", sha256: hash("socat") } }, sources: [], builder: "test" } };
    const { text, code, died } = await run({ from: pathToFileURL(dir).href }, pins);
    assert.equal(died, null, text);
    assert.equal(code, undefined, text);
    assert.match(text, /bwrap: .*, sha256 [0-9a-f]{64} \(this release's pin\)/);
    assert.match(text, /sandbox trial with .*\/bwrap: works/);
    assert.match(text, /relay trial with .*\/socat: works/);
    assert.match(text, /puts this dir first on the Bots' PATH by itself: within 30 seconds if it is running \(no restart needed\)/);
    const again = await run({ from: dir }, pins);
    assert.match(again.text, /OpenBots' prebuilt tools are installed already .* and pass their trials/);
  });
});

describe("the launcher's pin and the build's inputs agree (scripts/sandbox-tools/sources.json)", () => {
  const sources = JSON.parse(fs.readFileSync(path.join(here, "..", "..", "..", "scripts", "sandbox-tools", "sources.json"), "utf8"));
  const pin = PREBUILT_SANDBOX_TOOLS[sources.arch];

  it("names the same source versions and hashes and the same builder image", () => {
    assert.ok(pin, `a pin for ${sources.arch}`);
    assert.deepEqual(
      pin.sources,
      sources.sources.map((source) => `${source.name} ${source.version} (sha256 ${source.sha256})`),
    );
    assert.equal(pin.builder, sources.builder.image);
    const bubblewrap = sources.sources.find((source) => source.name === "bubblewrap");
    const socat = sources.sources.find((source) => source.name === "socat");
    assert.equal(pin.tools.bwrap.version, `bubblewrap ${bubblewrap.version}`);
    assert.match(pin.tools.socat.version, new RegExp(`^socat version ${socat.version.replaceAll(".", "\\.")} `));
    for (const entry of Object.values(pin.tools)) assert.match(entry.sha256, /^[0-9a-f]{64}$/);
  });
});

describe("the prebuilt tools this package carries (sandbox-tools/linux-x64)", () => {
  const dir = path.join(BUNDLED_TOOLS_ROOT, "linux-x64");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-prebuilt-carried-"));
  const layout = resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: path.join(root, "state") } });
  after(() => {
    const bin = path.join(root, "state", "tools", "bin");
    if (fs.existsSync(bin)) fs.chmodSync(bin, 0o755);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("are the source when no --from is given, checked against the pin like any other", async () => {
    const own = path.join(root, "carried");
    const carried = makeBundle(own, { bwrap: "#!/bin/sh\necho 'bubblewrap 9.9.8'\n" });
    const options = { bundled: own, trials: ownOnly(root), tmpdir: root, force: true, platform: "linux" };
    const result = await ensureSandboxTools(layout, { ...options, pins: { [process.arch]: carried } });
    assert.equal(result.action, "installed");
    assert.equal(result.source.label, own);
    // Other bytes in the package's copy are refused all the same.
    const other = makeBundle(path.join(root, "other"));
    await assert.rejects(ensureSandboxTools(layout, { ...options, pins: { [process.arch]: other } }), /not OpenBots' prebuilt bwrap/);
  });

  it("are exactly the pinned build, with its manifest and SHA256SUMS agreeing", () => {
    const pin = PREBUILT_SANDBOX_TOOLS.x64;
    for (const [name, want] of Object.entries(pin.tools)) {
      const bytes = fs.readFileSync(path.join(dir, name));
      assert.equal(sha256(bytes), want.sha256, `${name} is the pinned build`);
      assert.equal(bytes.length, want.size);
    }
    assert.equal(checkBuildManifest(fs.readFileSync(path.join(dir, BUILD_MANIFEST)), pin).problem, null);
    const sums = fs.readFileSync(path.join(dir, "SHA256SUMS"), "utf8").trim().split("\n").map((line) => line.split(/\s+/));
    assert.deepEqual(sums.map(([, name]) => name).sort(), ["bwrap", BUILD_MANIFEST, "socat"].sort());
    for (const [hash, name] of sums) assert.equal(sha256(fs.readFileSync(path.join(dir, name))), hash, name);
  });

  it("are the default source on Linux x64 only", () => {
    assert.equal(bundledToolsDir({ arch: "x64", platform: "linux" }), dir);
    assert.equal(bundledToolsDir({ arch: "arm64", platform: "linux" }), null);
    assert.equal(bundledToolsDir({ arch: "x64", platform: "darwin" }), null);
  });
});
