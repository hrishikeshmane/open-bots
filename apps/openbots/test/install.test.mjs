// The installed copy (install.mjs), update's flow (update.mjs) and uninstall's plan (uninstall.mjs),
// on throwaway state dirs with a stand-in package (no server, no network).
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import { CLI_INSTALL_DIRS } from "../src/control/sandbox.mjs";

import {
  CHECKOUT_SHIM_MARKER,
  COMPLETE_FILE,
  PAYLOAD,
  appPaths,
  currentVersion,
  archiveServerPin,
  installedServerVersions,
  installVersion,
  isReleaseVersion,
  pruneVersions,
  readInstall,
  removeShim,
  shimOwner,
  shimText,
  sumMismatches,
  switchCurrent,
  writeInstall,
  writeShim,
} from "../src/install.mjs";
import { PACKAGED } from "../src/kit.mjs";
import { botTmpRoot, ensureBotTmp, resolveLayout, STATE_MARKER, hasStateMarker } from "../src/paths.mjs";
import { nodeRuntimeDir, purgeRefusal, runUninstall, sizeWords, uninstallPlan } from "../src/uninstall.mjs";
import { feedVersions, fetchRelease, listedSum, nothingToUpdateWords, pickRelease, releaseSource, resolveRelease, runUpdate, supervisorVersion, versionSpec } from "../src/update.mjs";
import { SANDBOX_GUIDE_URL, busyPortSentence, codexSetupNote, downloadWords, findProviderCli, handOffArgs, liveLine, newerVersion, osRelease, probeSettled, providerLine, runSetup, sandboxPackagesCommand, setupSummary } from "../src/setup.mjs";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-install-test-"));
after(() => {
  const writable = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory() && !entry.isSymbolicLink()) {
        fs.chmodSync(full, 0o700);
        writable(full);
      }
    }
  };
  fs.chmodSync(scratch, 0o700);
  writable(scratch);
  fs.rmSync(scratch, { recursive: true, force: true });
});
let counter = 0;
const layoutFor = () => {
  const root = path.join(scratch, `state-${(counter += 1)}`);
  return { root, runDir: path.join(root, "run"), logDir: path.join(root, "logs"), t3Home: path.join(root, "t3"), dev: false };
};
const sha = (text) => crypto.createHash("sha256").update(text).digest("hex");

/** A stand-in release: a launcher that prints its version, SHA256SUMS, and a server package beside it. */
const SERVER_TAG = "v0.1.1-nightly.20261019.3348";
/**
 * A stand-in release: a launcher that prints its version, SHA256SUMS, and t3-pin.json pinning the
 * server's archive (`unlisted`: missing from SHA256SUMS; `serverTag: null`: a 0.5 release, which
 * carried the npm server package beside it instead).
 */
function fakePackage(version, { pin = "0.0.1-test", corrupt = false, serverTag = SERVER_TAG, unlisted = false } = {}) {
  const dir = path.join(scratch, `pkg-${version}-${(counter += 1)}`);
  const files = {
    "bin/openbots.mjs": `if (process.argv.includes("--version")) process.stdout.write("openbots ${version}\\n");\n`,
    "package.json": JSON.stringify(serverTag ? { name: "openbots", version } : { name: "openbots", version, dependencies: { t3: pin } }),
    "src/x.mjs": "export const x = 1;\n",
    "dist/kit/manifest.json": "{}\n",
    "web/index.html": "<html></html>\n",
    ...(serverTag ? { "t3-pin.json": JSON.stringify({ tag: serverTag, server: { sumsSha256: "0".repeat(64), archives: { "linux-x64": { sha256: "1".repeat(64) }, "darwin-arm64": { sha256: "2".repeat(64) } } } }) } : {}),
  };
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
  }
  fs.writeFileSync(path.join(dir, "SHA256SUMS"), `${Object.entries(files).filter(([file]) => !(unlisted && file === "t3-pin.json")).map(([file, text]) => `${sha(text)}  ${file}`).join("\n")}\n`);
  if (corrupt) fs.writeFileSync(path.join(dir, "src/x.mjs"), "export const x = 2;\n");
  if (serverTag) return dir;
  for (const name of ["t3", "@t3code/t3-linux-x64"]) {
    const pkg = path.join(dir, "node_modules", ...name.split("/"));
    fs.mkdirSync(pkg, { recursive: true });
    fs.writeFileSync(path.join(pkg, "package.json"), JSON.stringify({ name, version: pin, main: "index.js" }));
    fs.writeFileSync(path.join(pkg, "index.js"), "");
  }
  return dir;
}

describe("install.mjs: the installed copy", () => {
  it("installs a package as versions/<v>, read-only, once", () => {
    const layout = layoutFor();
    const source = fakePackage("1.0.0");
    const first = installVersion(layout, { sourceDir: source, version: "1.0.0" });
    assert.equal(first.changed, true);
    const dir = path.join(appPaths(layout).versionsDir, "1.0.0");
    assert.equal(fs.readFileSync(path.join(dir, COMPLETE_FILE), "utf8").trim(), "1.0.0");
    assert.equal(fs.statSync(path.join(dir, "src", "x.mjs")).mode & 0o222, 0, "files are read-only");
    assert.equal(fs.statSync(path.join(dir, "src")).mode & 0o222, 0, "dirs are read-only");
    assert.deepEqual(sumMismatches(dir), []);
    const again = installVersion(layout, { sourceDir: source, version: "1.0.0" });
    assert.equal(again.changed, false);
    assert.deepEqual(fs.readdirSync(appPaths(layout).versionsDir), ["1.0.0"], "no staging dir left");
  });

  it("refuses a package whose files differ from its SHA256SUMS, or a 0.5 release (an npm server, no archive pin), and leaves nothing", () => {
    const layout = layoutFor();
    assert.throws(() => installVersion(layout, { sourceDir: fakePackage("1.0.1", { corrupt: true }), version: "1.0.1" }), /differ from its SHA256SUMS.*src\/x\.mjs/);
    assert.throws(() => installVersion(layout, { sourceDir: fakePackage("0.5.0", { serverTag: null }), version: "0.5.0" }), /pins no chat server release archive .*OpenBots 0\.5 or earlier/);
    assert.deepEqual(fs.readdirSync(appPaths(layout).versionsDir), []);
  });

  it("a release that pins the server's archive installs without any server bytes, and its pin must be in SHA256SUMS", () => {
    const layout = layoutFor();
    const source = fakePackage("1.3.0");
    installVersion(layout, { sourceDir: source, version: "1.3.0" });
    const dir = path.join(appPaths(layout).versionsDir, "1.3.0");
    assert.equal(fs.existsSync(path.join(dir, "node_modules")), false);
    assert.equal(archiveServerPin(dir).tag, "v0.1.1-nightly.20261019.3348");
    assert.throws(() => installVersion(layout, { sourceDir: fakePackage("1.3.1", { unlisted: true }), version: "1.3.1" }), /t3-pin\.json isn't in its SHA256SUMS/);
    // The server versions the installed versions pin: an archive pin's tag, a 0.5 version's npm pin
    // (a 0.5 install updated to this one keeps it, for a rollback).
    const old = path.join(appPaths(layout).versionsDir, "0.5.0");
    fs.mkdirSync(old, { recursive: true });
    fs.writeFileSync(path.join(old, "package.json"), JSON.stringify({ name: "openbots", version: "0.5.0", dependencies: { t3: "0.0.1-test" } }));
    assert.deepEqual(installedServerVersions(layout).sort(), ["0.0.1-test", "0.1.1-nightly.20261019.3348"]);
  });

  it("switches current atomically and prunes to the versions it keeps", () => {
    const layout = layoutFor();
    for (const version of ["1.0.0", "1.1.0", "1.2.0"]) installVersion(layout, { sourceDir: fakePackage(version), version });
    assert.equal(currentVersion(layout), null);
    assert.equal(switchCurrent(layout, "1.1.0"), null);
    assert.equal(switchCurrent(layout, "1.2.0"), "1.1.0");
    assert.equal(currentVersion(layout), "1.2.0");
    assert.throws(() => switchCurrent(layout, "9.9.9"), /not installed/);
    assert.deepEqual(pruneVersions(layout, ["1.2.0", "1.1.0"]), ["1.0.0"]);
    assert.deepEqual(fs.readdirSync(appPaths(layout).versionsDir).sort(), ["1.1.0", "1.2.0"]);
  });

  it("keeps install.json owner-only and merges patches", () => {
    const layout = layoutFor();
    writeInstall(layout, { version: "1.0.0" });
    writeInstall(layout, { service: { kind: "cron", name: "openbots" } });
    assert.deepEqual(readInstall(layout), { version: "1.0.0", service: { kind: "cron", name: "openbots" } });
    assert.equal(fs.statSync(appPaths(layout).installFile).mode & 0o777, 0o600);
    assert.equal(fs.statSync(appPaths(layout).configDir).mode & 0o777, 0o700);
  });

  it("writes the command only where it wrote it before: never over the checkout's install-cli shim or another file", () => {
    const bin = path.join(scratch, `bin-${(counter += 1)}`);
    const options = { nodePath: "/opt/node/bin/node", launcher: "/s/app/current/bin/openbots.mjs", root: "/s/it's" };
    const first = writeShim(bin, options);
    assert.deepEqual([first.changed, first.conflict], [true, null]);
    assert.equal(shimOwner(first.file), "setup");
    assert.equal(fs.statSync(first.file).mode & 0o111, 0o111);
    assert.deepEqual([writeShim(bin, options).changed, writeShim(bin, options).conflict], [false, null]);
    const text = shimText(options);
    assert.match(text, /\[ -n "\$\{OPEN_BOTS_HOME:-\}" \] \|\| OPEN_BOTS_HOME='\/s\/it'\\''s'/);
    assert.match(text, /exec "\$node" '\/s\/app\/current\/bin\/openbots\.mjs' "\$@"/);
    fs.writeFileSync(first.file, `#!/bin/sh\n${CHECKOUT_SHIM_MARKER}\n`);
    assert.deepEqual(writeShim(bin, options), { file: first.file, changed: false, conflict: "checkout" });
    assert.equal(removeShim(first.file), false, "uninstall leaves the checkout's shim");
    fs.writeFileSync(first.file, "#!/bin/sh\necho mine\n");
    assert.equal(writeShim(bin, options).conflict, "other");
    assert.equal(writeShim(bin, options, { force: true }).changed, true);
    assert.equal(removeShim(first.file), true);
    assert.equal(fs.existsSync(first.file), false);
  });

  it("runs the shim: the recorded Node, else the one on PATH, and this state dir unless one is set", () => {
    const bin = path.join(scratch, `bin-${(counter += 1)}`);
    const launcher = path.join(scratch, `echo-${counter}.mjs`);
    fs.writeFileSync(launcher, "process.stdout.write(JSON.stringify({ home: process.env.OPEN_BOTS_HOME, args: process.argv.slice(2) }));\n");
    const { file } = writeShim(bin, { nodePath: "/nowhere/node", launcher, root: "/state/dir" });
    const run = (env) => JSON.parse(execFileSync(file, ["status", "--json"], { encoding: "utf8", env: { PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin`, ...env } }));
    assert.deepEqual(run({}), { home: "/state/dir", args: ["status", "--json"] });
    assert.equal(run({ OPEN_BOTS_HOME: "/other" }).home, "/other");
  });
});

describe("install.mjs: what an install trusts", () => {
  it("accepts only strict release versions, and refuses links: in the package, at versions/<v>, or as versions/", () => {
    for (const good of ["0.4.0", "1.2.3-rc.1", "0.2.1-qa.1"]) assert.equal(isReleaseVersion(good), true, good);
    for (const bad of ["../x", "1.2", "1.2.3/..", "1.2.3-", "01.2.3", "1.2.3-a..b", "", null]) assert.equal(isReleaseVersion(bad), false, String(bad));
    const layout = layoutFor();
    assert.throws(() => installVersion(layout, { sourceDir: fakePackage("1.0.0"), version: "../../escape" }), /isn't a release version/);
    const linked = fakePackage("1.0.3");
    fs.symlinkSync("/etc/passwd", path.join(linked, "web", "passwd"));
    assert.throws(() => installVersion(layout, { sourceDir: linked, version: "1.0.3" }), /symbolic link \(web\/passwd\)/);
    fs.mkdirSync(appPaths(layout).versionsDir, { recursive: true });
    const elsewhere = path.join(scratch, `elsewhere-${(counter += 1)}`);
    fs.mkdirSync(elsewhere);
    fs.symlinkSync(elsewhere, path.join(appPaths(layout).versionsDir, "1.0.4"));
    assert.throws(() => installVersion(layout, { sourceDir: fakePackage("1.0.4"), version: "1.0.4" }), /symbolic link; refusing/);
    assert.deepEqual(fs.readdirSync(elsewhere), [], "nothing written through the link");
  });
});

describe("update.mjs: a release is checked before any of it runs", () => {
  /** A release tarball (package/…, as npm pack lays it out) and its sha256. */
  const tarballOf = (version, { mutate, serverTag } = {}) => {
    const dir = path.join(scratch, `tgz-${(counter += 1)}`);
    const pkg = fakePackage(version, serverTag ? { serverTag } : {});
    fs.mkdirSync(dir);
    fs.cpSync(pkg, path.join(dir, "package"), { recursive: true });
    fs.rmSync(path.join(dir, "package", "node_modules"), { recursive: true, force: true });
    mutate?.(path.join(dir, "package"));
    const file = path.join(dir, `openbots-${(counter += 1)}.tgz`);
    execFileSync("tar", ["-czf", file, "-C", dir, "package"]);
    return { file, sha256: crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex") };
  };
  const recordingRun = () => {
    const calls = [];
    return { calls, run: (command, args, options) => (calls.push(command), spawnSync(command, args, options)) };
  };

  it("refuses no release named, and any release without its expected sha256", async () => {
    await assert.rejects(fetchRelease(null, {}), /name the release: `openbots update` \(the newest\), `openbots update <version>`/);
    const { file } = tarballOf("3.0.0");
    await assert.rejects(fetchRelease(file, {}), /pass --sha256/);
    await assert.rejects(fetchRelease("http://example.invalid/openbots.tgz", { sha256: "0".repeat(64) }), /must be https/);
    await assert.rejects(fetchRelease("openbots@1.2.3", { sha256: "0".repeat(64) }), /neither a release version, a release tarball/);
    // Loopback http only from the test copy of the release site the caller checked, never as typed.
    await assert.rejects(fetchRelease("http://127.0.0.1:9/x/openbots.tgz", { sha256: "0".repeat(64) }), /must be https/);
    await assert.rejects(fetchRelease("http://127.0.0.1:9/x/openbots.tgz", { sha256: "0".repeat(64), loopbackBase: "http://127.0.0.1:8" }), /must be https/);
    await assert.rejects(fetchRelease("http://10.0.0.1:9/x/openbots.tgz", { sha256: "0".repeat(64), loopbackBase: "http://10.0.0.1:9" }), /must be https/);
  });

  it("checks the tarball's sha256 before unpacking, then links, the version and SHA256SUMS, and never runs npm", async () => {
    const wrong = recordingRun();
    const { file } = tarballOf("3.0.1");
    await assert.rejects(fetchRelease(file, { sha256: "f".repeat(64), run: wrong.run, tmpRoot: scratch }), /sha256 is [0-9a-f]{64}, not the --sha256 given/);
    assert.deepEqual(wrong.calls, [], "nothing unpacked, nothing run");
    const escape = tarballOf("3.0.2", { mutate: (pkg) => fs.writeFileSync(path.join(pkg, "package.json"), JSON.stringify({ name: "openbots", version: "../../../x" })) });
    await assert.rejects(fetchRelease(escape.file, { sha256: escape.sha256, tmpRoot: scratch }), /isn't a release version/);
    const linked = tarballOf("3.0.3", { mutate: (pkg) => fs.symlinkSync("/etc", path.join(pkg, "web", "etc")) });
    await assert.rejects(fetchRelease(linked.file, { sha256: linked.sha256, tmpRoot: scratch }), /symbolic link \(package\/web\/etc\)/);
    const tampered = tarballOf("3.0.4", { mutate: (pkg) => fs.appendFileSync(path.join(pkg, "src", "x.mjs"), "// changed\n") });
    await assert.rejects(fetchRelease(tampered.file, { sha256: tampered.sha256, tmpRoot: scratch }), /differ from its SHA256SUMS \(src\/x\.mjs\)/);
    const good = recordingRun();
    const release = tarballOf("3.0.5");
    const fetched = await fetchRelease(release.file, { sha256: release.sha256, run: good.run, tmpRoot: scratch });
    assert.deepEqual([fetched.version, fetched.serverPin.tag, good.calls], ["3.0.5", SERVER_TAG, ["tar"]]);
    fetched.cleanup();
    // A release whose pin's tag climbs out of the URL or the runtime dir: refused before anything installs (security review LOW 1).
    const climbing = tarballOf("3.0.6", { serverTag: "v1/../../../../x" });
    await assert.rejects(fetchRelease(climbing.file, { sha256: climbing.sha256, tmpRoot: scratch }), /isn't a release tag/);
    // A 0.5 release (its server an npm package, no archive pin) is refused before anything installs.
    const old = tarballOf("0.5.0", {
      mutate: (pkg) => {
        fs.rmSync(path.join(pkg, "t3-pin.json"));
        const sums = path.join(pkg, "SHA256SUMS");
        fs.writeFileSync(sums, fs.readFileSync(sums, "utf8").split("\n").filter((line) => !line.endsWith("  t3-pin.json")).join("\n"));
      },
    });
    await assert.rejects(fetchRelease(old.file, { sha256: old.sha256, tmpRoot: scratch }), /carries its chat server the old way \(0\.5 and earlier\)/);
  });

});

describe("update.mjs: finding the release (GitHub, or its loopback test copy)", () => {
  const release = (tag, { draft = false, prerelease = tag.includes("-") } = {}) => ({ url: `https://api.github.com/repos/o/r/releases/${tag.length}`, tag_name: tag, draft, prerelease });

  it("takes GitHub over https, or only exactly http://127.0.0.1:<port> for tests", () => {
    assert.deepEqual(releaseSource({}), { web: "https://github.com/hrishikeshmane/open-bots", api: "https://api.github.com/repos/hrishikeshmane/open-bots", loopbackBase: null });
    assert.deepEqual(releaseSource({ OPEN_BOTS_RELEASE_TEST_BASE_URL: "http://127.0.0.1:4870" }), { web: "http://127.0.0.1:4870", api: "http://127.0.0.1:4870/api", loopbackBase: "http://127.0.0.1:4870" });
    for (const bad of ["http://example.com:80", "https://127.0.0.1:4870", "http://127.0.0.1:4870/", "http://127.0.0.1:4870/x", "http://localhost:4870", "http://127.0.0.2:4870", "http://127.0.0.1:", "http://127.0.0.1:4870\n"]) {
      assert.throws(() => releaseSource({ OPEN_BOTS_RELEASE_TEST_BASE_URL: bad }), (error) => error.word === "BAD_SETTING" && /must be http:\/\/127\.0\.0\.1:<port>/.test(error.message), bad);
    }
  });

  it("reads a version as typed, and a SHA256SUMS line by name", () => {
    assert.deepEqual(["0.6.1", "v0.6.1", "0.6.1-alpha.2", "./0.6.1", "0.6", "openbots-0.6.1.tgz", "v../x"].map(versionSpec), ["0.6.1", "0.6.1", "0.6.1-alpha.2", null, null, null, null]);
    const sums = `${"a".repeat(64)}  openbots-1.0.0.tgz.sig\n${"b".repeat(64)} *openbots-1.0.0.tgz\n${"c".repeat(64)}  OpenBots-1.0.0-x86_64.AppImage\n`;
    assert.equal(listedSum(sums, "openbots-1.0.0.tgz"), "b".repeat(64));
    assert.equal(listedSum(sums, "openbots-2.0.0.tgz"), null);
  });

  it("picks the highest newer release: stable ones for a stable install, any for a prerelease; never a draft", () => {
    const list = [release("v9.9.9", { draft: true }), release("v1.3.0-rc.1"), release("v1.2.0"), release("v1.10.0"), release("v1.1.0"), release("x1.20.0"), release("v1.11.0", { prerelease: true })];
    assert.equal(pickRelease(list, "1.1.0"), "1.10.0", "numeric order, prereleases and drafts skipped, a release marked prerelease too");
    assert.equal(pickRelease(list, "1.1.0-alpha.1"), "1.11.0", "a prerelease install takes any release");
    assert.equal(pickRelease([release("v1.3.0-rc.1"), release("v1.2.0")], "1.2.0"), null, "a stable install never moves to a prerelease");
    assert.equal(pickRelease([release("v1.3.0-rc.1"), release("v1.2.0")], "1.2.0-rc.1"), "1.3.0-rc.1");
    assert.equal(pickRelease(list, "1.11.0"), null, "nothing newer");
    assert.equal(pickRelease([release("v2.0.0", { draft: true })], "1.0.0"), null, "only a draft is newer");
    assert.equal(pickRelease({ message: "Not Found" }, "1.0.0"), null);
  });

  /** A loopback copy of the release site: `routes` maps a path to [status, body]; `seen` lists the paths asked for. */
  const site = async (routes) => {
    const seen = [];
    const server = http.createServer((request, response) => {
      seen.push(request.url);
      const [status, body] = routes[request.url] ?? [404, "Not Found"];
      response.writeHead(status, { "content-type": typeof body === "string" ? "text/plain" : "application/json" });
      response.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    return { base, seen, env: { OPEN_BOTS_RELEASE_TEST_BASE_URL: base }, close: () => new Promise((resolve) => server.close(resolve)) };
  };
  const tarball = (version, mutate) => {
    const dir = path.join(scratch, `site-${(counter += 1)}`);
    fs.mkdirSync(dir);
    fs.cpSync(fakePackage(version), path.join(dir, "package"), { recursive: true });
    mutate?.(path.join(dir, "package"));
    const file = path.join(dir, "release.tgz");
    execFileSync("tar", ["-czf", file, "-C", dir, "package"]);
    return fs.readFileSync(file);
  };

  it("finds the newest release, checks its tarball against the release's SHA256SUMS, and installs nothing on a bad sum", async () => {
    const good = tarball("1.2.0");
    const bytes = { "1.2.0": good, "1.3.0": tarball("1.3.0") };
    const routes = {
      "/api/releases?per_page=30": [200, [release("v9.0.0", { draft: true }), release("v1.3.0"), release("v1.2.0"), release("v1.1.0")]],
      "/releases/download/v1.3.0/SHA256SUMS": [200, `${sha(bytes["1.3.0"])}  OpenBots-1.3.0-x86_64.AppImage\n`],
      "/releases/download/v1.2.0/SHA256SUMS": [200, `${sha(Buffer.from("not it"))}  openbots-1.2.0.tgz\n`],
      "/releases/download/v1.2.0/openbots-1.2.0.tgz": [200, good],
      "/releases/download/v1.1.0/SHA256SUMS": [200, `${sha(bytes["1.2.0"])}  openbots-1.1.0.tgz\n`],
    };
    const fake = await site(routes);
    try {
      // The newest is 1.3.0 (the draft 9.0.0 skipped), whose SHA256SUMS has no line for its tarball: refused, nothing fetched after.
      await assert.rejects(resolveRelease({ installed: "1.1.0", env: fake.env }), (error) => error.word === "HASH_MISMATCH" && /SHA256SUMS lists no openbots-1\.3\.0\.tgz/.test(error.message));
      assert.ok(!fake.seen.some((url) => url.includes("v9.0.0")), "the draft is never asked for");
      // Exactly 1.2.0 (an older one too): its SHA256SUMS names another sha256, so the tarball is refused before it is unpacked.
      const older = await resolveRelease({ spec: "v1.2.0", installed: "1.3.0", env: fake.env });
      assert.deepEqual(older, { version: "1.2.0", url: `${fake.base}/releases/download/v1.2.0/openbots-1.2.0.tgz`, sha256: sha(Buffer.from("not it")), loopbackBase: fake.base });
      const untar = [];
      await assert.rejects(fetchRelease(older.url, { sha256: older.sha256, loopbackBase: older.loopbackBase, tmpRoot: scratch, expectedFrom: "the one the release's SHA256SUMS lists", run: (...args) => (untar.push(args), spawnSync(...args)) }), (error) => error.word === "HASH_MISMATCH" && /not the one the release's SHA256SUMS lists; nothing was installed/.test(error.message));
      assert.deepEqual(untar, [], "nothing unpacked");
      // With the right line it is fetched over the loopback copy and checked like any release.
      routes["/releases/download/v1.2.0/SHA256SUMS"] = [200, `${sha(good)}  openbots-1.2.0.tgz\n`];
      const right = await resolveRelease({ spec: "1.2.0", installed: "1.1.0", env: fake.env });
      const fetched = await fetchRelease(right.url, { sha256: right.sha256, loopbackBase: right.loopbackBase, tmpRoot: scratch });
      assert.equal(fetched.version, "1.2.0");
      fetched.cleanup();
      // A version with no release says so.
      await assert.rejects(resolveRelease({ spec: "4.0.0", installed: "1.1.0", env: fake.env }), /OpenBots 4\.0\.0 has no release \(the releases are on http:\/\/127\.0\.0\.1:\d+\/releases\)/);
      // Nothing newer: no download at all.
      const before = fake.seen.length;
      assert.deepEqual(await resolveRelease({ installed: "1.3.0", env: fake.env }), { version: null, newest: "1.3.0" });
      assert.deepEqual(fake.seen.slice(before), ["/api/releases?per_page=30"]);
    } finally {
      await fake.close();
    }
  });

  it("a stable install falls back to GitHub's newest stable page when the list doesn't answer; a prerelease install says why", async () => {
    const fake = await site({
      "/api/releases?per_page=30": [403, { message: "API rate limit exceeded" }],
      "/releases/latest": [200, { tag_name: "v1.4.0", update_url: "/x" }],
      "/releases/download/v1.4.0/SHA256SUMS": [200, `${"d".repeat(64)}  openbots-1.4.0.tgz\n`],
    });
    try {
      assert.equal((await resolveRelease({ installed: "1.2.0", env: fake.env })).version, "1.4.0");
      assert.deepEqual(await resolveRelease({ installed: "1.4.0", env: fake.env }), { version: null, newest: "1.4.0" });
      await assert.rejects(resolveRelease({ installed: "1.2.0-rc.1", env: fake.env }), /answered HTTP 403 for the release list \(GitHub limits how often one address may ask/);
    } finally {
      await fake.close();
    }
    // GitHub's latest page with no stable release yet: 200 without a tag_name, which is "none".
    const empty = await site({ "/api/releases?per_page=30": [500, "oops"], "/releases/latest": [200, {}] });
    try {
      assert.deepEqual(await resolveRelease({ installed: "1.0.0", env: empty.env }), { version: null, newest: null });
    } finally {
      await empty.close();
    }
  });

  /** GitHub's releases feed as it is served: `entries` newest first, each `[href, body]`. */
  const feed = (web, entries) => `<?xml version="1.0" encoding="UTF-8"?>\n<feed xmlns="http://www.w3.org/2005/Atom">\n  <link type="text/html" rel="alternate" href="${web}/releases"/>\n${entries.map(([href, body = "notes"]) => `  <entry>\n    <link rel="alternate" type="text/html" href="${href}"/>\n    <content type="html">${body}</content>\n  </entry>\n`).join("")}</feed>\n`;

  it("a prerelease install finds the version through the releases feed when the list refuses or fails, and only then", async () => {
    const routes = {};
    const fake = await site(routes);
    const page = (version) => [`${fake.base}/releases/tag/v${version}`];
    /** Release `version` with its files, or without its tarball, or with a SHA256SUMS that doesn't list it. */
    const publish = (version, { tarball = true, listed = `openbots-${version}.tgz` } = {}) => {
      routes[`/releases/download/v${version}/SHA256SUMS`] = [200, `${"d".repeat(64)}  ${listed}\n`];
      if (tarball) routes[`/releases/download/v${version}/openbots-${version}.tgz`] = [200, "bytes"];
    };
    const list = "/api/releases?per_page=30";
    const find = (installed) => resolveRelease({ installed, env: fake.env });
    try {
      publish("0.6.0-alpha.9");
      publish("0.6.0-alpha.14");
      // The highest by version, wherever the feed has it; every way the list can fail.
      routes["/releases.atom"] = [200, feed(fake.base, [page("0.6.0-alpha.9"), page("0.6.0-alpha.14"), page("0.6.0-alpha.13")])];
      for (const answer of [[403, { message: "API rate limit exceeded" }], [429, "no"], [500, "oops"], [200, "<html>a proxy's own page</html>"]]) {
        routes[list] = answer;
        assert.deepEqual(await find("0.6.0-alpha.13"), { version: "0.6.0-alpha.14", url: `${fake.base}/releases/download/v0.6.0-alpha.14/openbots-0.6.0-alpha.14.tgz`, sha256: "d".repeat(64), loopbackBase: fake.base });
      }
      routes[list] = [403, "no"];
      assert.deepEqual(await find("0.6.0-alpha.14"), { version: null, newest: "0.6.0-alpha.14" });
      // A bare tag or a draft (no files), one without its tarball, one whose SHA256SUMS doesn't list it: the next is taken.
      publish("0.6.0-alpha.16", { tarball: false });
      publish("0.6.0-alpha.15", { listed: "other.tgz" });
      routes["/releases.atom"] = [200, feed(fake.base, [page("0.6.0-alpha.17"), page("0.6.0-alpha.16"), page("0.6.0-alpha.15"), page("0.6.0-alpha.14")])];
      assert.equal((await find("0.6.0-alpha.13")).version, "0.6.0-alpha.14");
      assert.deepEqual(await find("0.6.0-alpha.14"), { version: null, newest: "0.6.0-alpha.14" }, "only names without files are newer");
      // GitHub doesn't say whether the highest is there: never an older one in its place.
      routes["/releases/download/v0.6.0-alpha.17/SHA256SUMS"] = [503, "busy"];
      await assert.rejects(find("0.6.0-alpha.13"), /answered HTTP 403 for the release list/);
      // The feed names nothing, or refuses too: one line that names the way out.
      for (const answer of [[200, feed(fake.base, [])], [403, "no"]]) {
        routes["/releases.atom"] = answer;
        for (const failed of [[403, "no"], [500, "oops"]]) {
          routes[list] = failed;
          await assert.rejects(find("0.6.0-alpha.13"), (error) => /for the release list/.test(error.message) && error.message.includes("name the version: `openbots update <version>`") && !error.message.includes("\n"));
        }
      }
      // A list that answers is the only one asked, and a stable install never asks the feed.
      routes["/releases.atom"] = [200, feed(fake.base, [page("0.6.0-alpha.14")])];
      routes["/releases/latest"] = [200, {}];
      fake.seen.length = 0;
      routes[list] = [200, []];
      assert.deepEqual(await find("0.6.0-alpha.13"), { version: null, newest: null });
      routes[list] = [403, "no"];
      assert.deepEqual(await find("0.5.0"), { version: null, newest: null });
      assert.ok(!fake.seen.includes("/releases.atom"));
    } finally {
      await fake.close();
    }
  });

  it("takes from the feed only this repository's release pages with a release version, highest first", () => {
    const web = "https://github.com/o/r";
    const text = feed(web, [
      ["https://github.com/o/other/releases/tag/v9.0.0"],
      ["https://github.com/o/x/releases/tag/v9.0.0"], // as long as this repository's own name
      [`${web}/releases/tag/v9.0`],
      [`${web}/releases/tag/v9.0.0/../../x`],
      [`${web}/releases/tag/v9.0.0-${"a".repeat(64)}`],
      [`${web}/releases/tag/nightly`],
      [`${web}/releases/tag/v1.1.0`],
      [`${web}/releases/tag/v1.2.0-rc.9`, `see &lt;link rel=&quot;alternate&quot; href=&quot;${web}/releases/tag/v8.0.0&quot;/&gt; ${web}/releases/tag/v8.0.0`],
      [`${web}/releases/tag/v1.2.0-rc.10`],
      [`${web}/releases/tag/v1.2.0`],
      [`${web}/releases/tag/v1.2.0`],
    ]);
    assert.deepEqual(feedVersions(text, web), ["1.2.0", "1.2.0-rc.10", "1.2.0-rc.9", "1.1.0"]);
    assert.deepEqual(feedVersions("<html>a proxy's own page</html>", web), []);
  });

  it("with no release at all it says so, never that the installed one is the newest (mac-pass)", async () => {
    // GitHub's list for a repo with no release yet is [] (and 404 for one it can't see).
    for (const answer of [[200, []], [404, { message: "Not Found" }], [200, [release("v0.7.0", { draft: true })]]]) {
      const fake = await site({ "/api/releases?per_page=30": answer });
      try {
        const found = await resolveRelease({ installed: "0.6.0-alpha.13", env: fake.env });
        assert.deepEqual(found, { version: null, newest: null });
        assert.equal(nothingToUpdateWords("0.6.0-alpha.13", found.newest, fake.base), `there is no OpenBots release yet (see ${fake.base}/releases): OpenBots 0.6.0-alpha.13 stays, nothing to update`);
      } finally {
        await fake.close();
      }
    }
    const web = "https://github.com/x/y";
    assert.equal(nothingToUpdateWords("1.2.0", null, web), "there is no OpenBots stable release yet (see https://github.com/x/y/releases): OpenBots 1.2.0 stays, nothing to update");
    assert.equal(nothingToUpdateWords("1.2.0", "1.2.0", web), "OpenBots 1.2.0 is the newest stable release: nothing to update");
    assert.equal(nothingToUpdateWords("0.6.0-alpha.13", "0.6.0-alpha.12", web), "OpenBots 0.6.0-alpha.13 is newer than the newest release, 0.6.0-alpha.12: nothing to update");
  });

  it("refuses a test override that isn't loopback before asking anything", async () => {
    let asked = 0;
    await assert.rejects(resolveRelease({ installed: "1.0.0", env: { OPEN_BOTS_RELEASE_TEST_BASE_URL: "http://example.com:80" }, download: async () => ((asked += 1), new Response("[]")) }), (error) => error.word === "BAD_SETTING");
    assert.equal(asked, 0);
  });

  it("says what failed when GitHub can't be reached", async () => {
    const offline = async () => {
      throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
    };
    await assert.rejects(resolveRelease({ installed: "1.0.0-rc.1", env: {}, download: offline }), /couldn't reach api\.github\.com for the release list \(ECONNREFUSED\): check the connection/);
  });
});

describe("update.mjs: switch, restart, roll back", () => {
  const install = (layout, versions) => {
    for (const version of versions) installVersion(layout, { sourceDir: fakePackage(version), version });
  };
  const releaseOf = (layout, version) => ({ version, dir: null, cleanup() {}, install: () => install(layout, [version]) });
  const steps = (layout, version, { healthy = () => true, running = true, confirm = true, check = true } = {}) => {
    const log = [];
    const release = releaseOf(layout, version);
    return {
      log,
      options: {
        layout,
        say: (line) => log.push(line),
        fetch: () => release,
        install: (r) => r.install(),
        check: () => check,
        confirm: async () => confirm,
        running: () => running,
        restart: (v) => (log.push(`restart ${v}`), null),
        healthy: async (v) => healthy(v),
      },
    };
  };

  it("installs beside, switches, restarts and keeps the previous version", async () => {
    const layout = layoutFor();
    install(layout, ["1.0.0"]);
    switchCurrent(layout, "1.0.0");
    const { log, options } = steps(layout, "1.1.0");
    const result = await runUpdate(options);
    assert.deepEqual(result, { outcome: "updated", from: "1.0.0", to: "1.1.0" });
    // The first line and the last both name the two versions.
    assert.deepEqual([log[0], log.at(-1)], ["updating OpenBots 1.0.0 -> 1.1.0", "OpenBots 1.0.0 -> 1.1.0: 1.1.0 is up (1.0.0 is kept for a rollback)"]);
    assert.equal(currentVersion(layout), "1.1.0");
    assert.deepEqual([readInstall(layout).version, readInstall(layout).previous], ["1.1.0", "1.0.0"]);
    assert.ok(log.includes("restart 1.1.0"));
    assert.match(log.join("\n"), /Restarting stops replies that are in progress/);
  });

  it("goes back to the previous version when the new one doesn't come up", async () => {
    const layout = layoutFor();
    install(layout, ["1.0.0"]);
    switchCurrent(layout, "1.0.0");
    const { log, options } = steps(layout, "1.1.0", { healthy: (v) => v === "1.0.0" });
    const result = await runUpdate(options);
    assert.equal(result.outcome, "rolled-back");
    assert.equal(currentVersion(layout), "1.0.0");
    assert.deepEqual(log.filter((line) => line.startsWith("restart")), ["restart 1.1.0", "restart 1.0.0"]);
    assert.match(log.join("\n"), /didn't come up within 2 minutes: going back to 1\.0\.0/);
    assert.equal(log.at(-1), "OpenBots 1.0.0 is running again (1.1.1 didn't come up)".replace("1.1.1", "1.1.0"));
    assert.deepEqual([readInstall(layout).version, readInstall(layout).previous], ["1.0.0", "1.1.0"]);
  });

  it("what ran could not be stopped: the version it is stays current, both stay installed, and it says so", async () => {
    const layout = layoutFor();
    install(layout, ["0.9.0", "1.0.0"]);
    switchCurrent(layout, "1.0.0");
    const { log, options } = steps(layout, "1.1.0");
    const stuck = { ...options, restart: (v) => (log.push(`restart ${v}`), 4242), healthy: () => assert.fail("nothing to wait for") };
    await assert.rejects(runUpdate(stuck), (error) => error.word === "SERVER_NOT_STOPPED" && /OpenBots 1\.0\.0 \(pid 4242\) did not stop: it still runs, so it was not updated\. 1\.0\.0 stays current/.test(error.message));
    assert.equal(currentVersion(layout), "1.0.0");
    assert.equal(readInstall(layout).version, "1.0.0");
    assert.deepEqual(log.filter((line) => line.startsWith("restart")), ["restart 1.1.0"]);
    assert.deepEqual(fs.readdirSync(appPaths(layout).versionsDir).sort(), ["0.9.0", "1.0.0", "1.1.0"], "nothing is pruned from under it");
  });

  it("a server that fails its checksum (an async install step) leaves the current version current and running", async () => {
    const layout = layoutFor();
    install(layout, ["1.0.0"]);
    switchCurrent(layout, "1.0.0");
    const { log, options } = steps(layout, "1.1.0");
    const badServer = async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      throw new Error("t3-x.tar.gz has sha256 0123…, not the pinned abcd…");
    };
    await assert.rejects(runUpdate({ ...options, install: badServer }), /not the pinned/);
    assert.equal(currentVersion(layout), "1.0.0");
    assert.ok(!log.some((line) => line.startsWith("restart")), "nothing restarted");
    assert.deepEqual(fs.readdirSync(appPaths(layout).versionsDir), ["1.0.0"]);
  });

  it("after an update only the runtimes the kept versions pin stay", async () => {
    const layout = { ...layoutFor(), runtimeDir: null };
    layout.runtimeDir = path.join(layout.root, "runtime");
    const key = (v) => `t3-${v}-${process.platform}-${process.arch}`;
    install(layout, ["1.0.0"]);
    switchCurrent(layout, "1.0.0");
    for (const v of [SERVER_TAG.slice(1), "0.0.0-gone"]) fs.mkdirSync(path.join(layout.runtimeDir, key(v)), { recursive: true });
    await runUpdate(steps(layout, "1.1.0").options);
    assert.deepEqual(fs.readdirSync(layout.runtimeDir), [key(SERVER_TAG.slice(1))]);
  });

  it("A runs on through A -> B -> C without a restart: A's version and runtime are kept (security review LOW 3)", async () => {
    const layout = { ...layoutFor(), runtimeDir: null };
    layout.runtimeDir = path.join(layout.root, "runtime");
    const tags = { "1.0.0": "v0.1.0-nightly.1", "1.1.0": "v0.1.0-nightly.2", "1.2.0": "v0.1.0-nightly.3" };
    const key = (v) => `t3-${tags[v].slice(1)}-${process.platform}-${process.arch}`;
    // A version and its runtime, as update installs them.
    const put = (v) => {
      fs.mkdirSync(path.join(layout.runtimeDir, key(v)), { recursive: true });
      installVersion(layout, { sourceDir: fakePackage(v, { serverTag: tags[v] }), version: v });
    };
    put("1.0.0");
    switchCurrent(layout, "1.0.0");
    const declined = (v) => ({ ...steps(layout, v, { confirm: false }).options, fetch: () => ({ version: v, dir: null, cleanup() {} }), install: () => put(v), runningVersion: () => "1.0.0" });
    assert.equal((await runUpdate(declined("1.1.0"))).outcome, "switched");
    assert.equal((await runUpdate(declined("1.2.0"))).outcome, "switched");
    assert.equal(currentVersion(layout), "1.2.0");
    assert.deepEqual(fs.readdirSync(appPaths(layout).versionsDir).sort(), ["1.0.0", "1.1.0", "1.2.0"], "the running 1.0.0 stays beside current and previous");
    assert.deepEqual(fs.readdirSync(layout.runtimeDir).sort(), ["1.0.0", "1.1.0", "1.2.0"].map(key).sort(), "and so does its runtime");
    // Once 1.2.0 runs, the next update prunes what nothing runs or pins any more.
    tags["1.3.0"] = "v0.1.0-nightly.4";
    const after = { ...steps(layout, "1.3.0").options, fetch: () => ({ version: "1.3.0", dir: null, cleanup() {} }), install: () => put("1.3.0"), runningVersion: () => "1.3.0" };
    await runUpdate(after);
    assert.deepEqual(fs.readdirSync(appPaths(layout).versionsDir).sort(), ["1.2.0", "1.3.0"]);
    assert.deepEqual(fs.readdirSync(layout.runtimeDir).sort(), [key("1.2.0"), key("1.3.0")].sort());
  });

  it("switches without a restart when declined, and refuses a release whose own check fails", async () => {
    const layout = layoutFor();
    install(layout, ["1.0.0"]);
    switchCurrent(layout, "1.0.0");
    const declined = steps(layout, "1.1.0", { confirm: false });
    assert.equal((await runUpdate(declined.options)).outcome, "switched");
    assert.ok(!declined.log.some((line) => line.startsWith("restart")));
    assert.equal(declined.log.at(-1), "OpenBots 1.0.0 -> 1.1.0: 1.1.0 is current; 1.0.0 keeps running until `openbots restart`");
    const failing = steps(layout, "1.2.0", { check: false });
    await assert.rejects(runUpdate(failing.options), /its own check failed; 1\.1\.0 stays current/);
    assert.equal(currentVersion(layout), "1.1.0");
    const same = steps(layout, "1.1.0");
    assert.equal((await runUpdate(same.options)).outcome, "current");
    assert.deepEqual(same.log, ["OpenBots 1.1.0 is already the current version"]);
  });

  it("says in one line when a release of the installed version has other files, and changes nothing (QA v0.5)", async () => {
    const layout = layoutFor();
    install(layout, ["1.1.0"]);
    switchCurrent(layout, "1.1.0");
    const run = async (dir) => {
      const log = [];
      const result = await runUpdate({ ...steps(layout, "1.1.0").options, say: (line) => log.push(line), fetch: () => ({ version: "1.1.0", dir, cleanup() {}, install: () => assert.fail("nothing is installed") }) });
      return { result, log };
    };
    const identical = await run(fakePackage("1.1.0"));
    assert.deepEqual(identical.log, ["OpenBots 1.1.0 is already the current version"]);
    const rebuilt = fakePackage("1.1.0");
    fs.writeFileSync(path.join(rebuilt, "SHA256SUMS"), `${fs.readFileSync(path.join(rebuilt, "SHA256SUMS"), "utf8")}${sha("more")}  src/more.mjs\n`);
    const differs = await run(rebuilt);
    assert.equal(differs.result.outcome, "refused", "a refusal, which the CLI exits 1 on, never the no-op's \"current\" (QA v0.6)");
    assert.deepEqual(differs.log, ["This release says OpenBots 1.1.0, the installed version, but its files differ: nothing changed. To install it, pack it under a version of its own (`npm run pack -- --version 1.1.1-dev.1`) and update to that."]);
    assert.equal(currentVersion(layout), "1.1.0");
  });

  it("reads which version a supervisor runs from its argv", () => {
    assert.equal(supervisorVersion(layoutFor(), process.pid), null);
  });
});

describe("uninstall.mjs", () => {
  it("lists the service, the command and the versions, keeps the data unless --purge, and asks", async () => {
    const layout = layoutFor();
    install2(layout);
    const bin = path.join(scratch, `bin-${(counter += 1)}`);
    const { file } = writeShim(bin, { nodePath: process.execPath, launcher: appPaths(layout).launcher, root: layout.root });
    writeInstall(layout, { binFile: file, service: { kind: "cron", name: "openbots-test" } });
    const plan = uninstallPlan(layout, {});
    assert.deepEqual([plan.service.kind, plan.command, plan.app, plan.purge], ["cron", file, appPaths(layout).appRoot, []]);
    const said = [];
    const declined = await runUninstall({ layout, plan, say: (line) => said.push(line), confirm: async () => false, stop: async () => assert.fail("stopped"), removeService: async () => assert.fail("removed") });
    assert.equal(declined, false);
    assert.match(said.join("\n"), /are kept\. `openbots uninstall --purge` removes them too\.[\s\S]*Left as it is\./);
    // It says it stops OpenBots first, whatever is installed (release-check), before the list.
    assert.equal(said[0], "This stops OpenBots and removes:");
    const events = [];
    const done = [];
    await runUninstall({ layout, plan, say: (line) => done.push(line), confirm: async () => true, stop: async () => events.push("stop"), removeService: async () => events.push("service") });
    assert.deepEqual(events, ["stop", "service"]);
    assert.equal(fs.existsSync(file), false);
    assert.equal(fs.existsSync(appPaths(layout).appRoot), false);
    assert.ok(fs.existsSync(appPaths(layout).installFile), "the data stays");
    // The Bots sign in with the owner's own Claude Code login (sandbox.mjs ownerLoginStore): the line claims only that uninstall leaves both alone.
    assert.ok(done.includes("OpenBots is uninstalled. If you connected apps, also revoke OpenBots' access at each service (removing its files doesn't). Your own ~/.claude and ~/.codex are left as they are."), done.join("\n"));
    assert.doesNotMatch(done.join("\n"), /never used/);
  });

  it("without --purge, says what stays and its size, and how to delete it with nothing of OpenBots left (no npx)", async () => {
    const home = path.join(scratch, `home-${(counter += 1)}`);
    const layout = layoutFor();
    install2(layout);
    writeInstall(layout, { version: "2.0.0" });
    fs.writeFileSync(path.join(layout.root, "chat.db"), Buffer.alloc(2_500_000));
    fs.mkdirSync(path.join(home, ".cache", "openbots"), { recursive: true });
    fs.writeFileSync(path.join(home, ".cache", "openbots", "server.tar.gz"), Buffer.alloc(1_200_000));
    const plan = uninstallPlan(layout, { home, env: {} });
    assert.deepEqual(plan.purge, [], "nothing of the data goes without a yes");
    assert.deepEqual(plan.purgeable, [layout.root, path.join(home, ".cache", "openbots")]);
    const said = [];
    await runUninstall({ layout, plan, home, say: (line) => said.push(line), confirm: async () => true, stop: async () => {}, removeService: async () => {} });
    const text = said.join("\n");
    // The words may name this test's scratch folders, whose random names can hold the letters "npx":
    // what must not be there is npx as a command, so those paths go before the match.
    const words = [fs.realpathSync(scratch), scratch].reduce((all, dir) => all.replaceAll(dir, "<scratch>"), text);
    assert.doesNotMatch(words, /\bnpx\b/, "uninstall just removed the Node npx would need");
    const stays = said.find((line) => line.startsWith("Still on this computer"));
    assert.match(stays, /^Still on this computer, \d+ MB in all: /);
    // The Bots' own folders (projects/) are in the state dir: the files they made are named.
    assert.match(stays, /your Bots and the files they made, chats, the Bots' sign-ins, logs, settings and the chat server, \d+ MB\)/);
    assert.ok(said.includes(`Your Bots and the files they made, chats, the Bots' sign-ins and settings under ${layout.root} are kept. \`openbots uninstall --purge\` removes them too.`), text);
    assert.match(stays, /~\/\.cache\/openbots \(downloads OpenBots can fetch again, 1 MB\)/);
    const quoted = `'${layout.root}' '${path.join(home, ".cache", "openbots")}'`;
    assert.ok(said.includes(`To delete it too, which can't be undone: chmod -R u+w ${quoted} && rm -rf ${quoted}`), text);
    assert.ok(fs.existsSync(layout.root) && fs.existsSync(path.join(home, ".cache", "openbots")), "still there");
  });

  it("at a terminal it asks, no by default, whether to delete the data too; yes deletes only what --purge would", async () => {
    const home = path.join(scratch, `home-${(counter += 1)}`);
    const ask = async (answer) => {
      const layout = layoutFor();
      install2(layout);
      writeInstall(layout, { version: "2.0.0" });
      const plan = uninstallPlan(layout, { home, env: {} });
      const asked = [];
      const said = [];
      await runUninstall({ layout, plan, home, say: (line) => said.push(line), confirm: async () => true, askPurge: async (question) => (asked.push(question), answer), stop: async () => {}, removeService: async () => {} });
      return { layout, asked, said };
    };
    const no = await ask(false);
    assert.equal(no.asked.length, 1);
    assert.match(no.asked[0], /^ {2}Also delete .+ \(your Bots and the files they made, chats, the Bots' sign-ins, logs, settings and the chat server, \d+ (KB|MB)\)\? This can't be undone\. \[y\/N\] $/);
    assert.ok(fs.existsSync(no.layout.root), "no keeps it");
    const yes = await ask(true);
    assert.equal(fs.existsSync(yes.layout.root), false, "yes deletes it");
    assert.ok(yes.said.includes(`removed ${yes.layout.root}`));
    assert.ok(!yes.said.some((line) => line.startsWith("Still on this computer")));
  });

  it("sizes read as a person reads them", () => {
    assert.equal(sizeWords(1_034_000_000), "1.0 GB");
    assert.equal(sizeWords(180_400_000), "180 MB");
    assert.equal(sizeWords(12_300), "12 KB");
    assert.equal(sizeWords(0), "1 KB");
  });

  it("--purge refuses /, the home dir, its dot-dirs, the temp dir, a link and a live server's dir", () => {
    const home = path.join(scratch, `home-${(counter += 1)}`);
    for (const dir of [".claude", ".codex", ".cache", ".openbots", ".t3"]) fs.mkdirSync(path.join(home, dir), { recursive: true });
    const env = {};
    assert.match(purgeRefusal("/", { home, env }), /filesystem's root/);
    assert.match(purgeRefusal(home, { home, env }), /home directory/);
    assert.match(purgeRefusal(scratch, { home, env }), /holds\) your home/);
    for (const dir of [".claude", ".codex", ".cache"]) assert.match(purgeRefusal(path.join(home, dir), { home, env }), /dot-dir of your home/, dir);
    assert.equal(purgeRefusal(path.join(home, ".openbots"), { home, env }), null, "the default state dir is OpenBots' own");
    assert.match(purgeRefusal(os.tmpdir(), { home, env }), /temp dir|holds\) your home/);
    // macOS: /tmp is a link to /private/tmp, refused as one.
    assert.match(purgeRefusal("/tmp", { home, env }), /temp dir|holds\) your home|symbolic link/);
    fs.symlinkSync(path.join(home, ".claude"), path.join(home, "link"));
    assert.match(purgeRefusal(path.join(home, "link"), { home, env }), /symbolic link/);
    assert.match(purgeRefusal(path.join(home, ".t3"), { home, env }), /live server directory|doesn't exist|dot-dir/);
  });

  it("--purge plans only a marked state dir and the exact <cache>/openbots, never OPEN_BOTS_CACHE_DIR as given", () => {
    const home = path.join(scratch, `home-${(counter += 1)}`);
    fs.mkdirSync(path.join(home, ".cache", "openbots"), { recursive: true });
    fs.mkdirSync(path.join(home, "xdg", "openbots"), { recursive: true });
    const unmarked = layoutFor();
    fs.mkdirSync(unmarked.root, { recursive: true });
    const plan = uninstallPlan(unmarked, { purge: true, home, env: { OPEN_BOTS_CACHE_DIR: path.join(home, ".cache") } });
    assert.deepEqual(plan.purge, [path.join(home, ".cache", "openbots")]);
    assert.deepEqual(plan.kept.map((entry) => entry.dir), [unmarked.root, path.join(home, ".cache")]);
    assert.match(plan.kept[0].why, /doesn't carry OpenBots' state marker/);
    assert.match(plan.kept[1].why, /OPEN_BOTS_CACHE_DIR/);
    const marked = layoutFor();
    writeInstall(marked, {});
    assert.equal(hasStateMarker(marked.root), true);
    const xdg = uninstallPlan(marked, { purge: true, home, env: { XDG_CACHE_HOME: path.join(home, "xdg") } });
    assert.deepEqual(xdg.purge, [marked.root, path.join(home, "xdg", "openbots")]);
    // A marker copied from another dir doesn't count.
    const copied = layoutFor();
    fs.mkdirSync(copied.root, { recursive: true });
    fs.copyFileSync(path.join(marked.root, STATE_MARKER), path.join(copied.root, STATE_MARKER));
    assert.equal(hasStateMarker(copied.root), false);
  });

  it("--purge removes the Bots' short temp root outside the state dir (macOS), only the one whose marker names it", async () => {
    const own = process.env.OPEN_BOTS_SHORT_TMP_DIR;
    const parent = own ?? fs.mkdtempSync(path.join(scratch, "short-"));
    process.env.OPEN_BOTS_SHORT_TMP_DIR = parent;
    try {
      const withTmp = () => {
        const layout = layoutFor();
        writeInstall(layout, {});
        // A root long enough that macOS puts its temp root in the short parent.
        layout.botTmpDir = botTmpRoot(path.join(layout.root, "x".repeat(40)), { platform: "darwin", uid: process.getuid(), parent });
        layout.codexTmpDir = path.join(layout.root, "codex-bots-tmp");
        return layout;
      };
      const layout = withTmp();
      ensureBotTmp(layout);
      const plan = uninstallPlan(layout, { purge: true, home: path.join(scratch, "nohome"), env: {} });
      assert.deepEqual(plan.purge, [layout.root, layout.botTmpDir]);
      const said = [];
      // A home that holds none of these folders, so they print whole (the scratch dir can sit under the real home).
      await runUninstall({ layout, plan, say: (line) => said.push(line), confirm: async () => true, stop: async () => {}, removeService: async () => {}, home: path.join(scratch, "nohome") });
      assert.ok(said.includes(`  ${layout.botTmpDir}: the Bots' temp files`), said.join("\n"));
      assert.ok(said.includes(`  ${layout.root}: your Bots and the files they made, chats, the Bots' sign-ins, logs and settings`), said.join("\n"));
      assert.equal(fs.existsSync(layout.botTmpDir), false, "the temp root is gone");
      // Another state dir's temp root (its marker names that dir) is never taken.
      const other = withTmp();
      ensureBotTmp(other);
      const stranger = { ...withTmp(), botTmpDir: other.botTmpDir };
      assert.deepEqual(uninstallPlan(stranger, { purge: true, home: path.join(scratch, "nohome"), env: {} }).purge, [stranger.root]);
    } finally {
      if (own === undefined) delete process.env.OPEN_BOTS_SHORT_TMP_DIR;
      else process.env.OPEN_BOTS_SHORT_TMP_DIR = own;
    }
  });

  it("hands a bare npx openbots to the install as setup, never as an empty argv the install reads as status (QA v0.5 bug 3)", () => {
    assert.deepEqual(handOffArgs([], "setup", undefined), ["setup"]);
    assert.deepEqual(handOffArgs(["--yes", "--no-service"], "setup", undefined), ["setup", "--yes", "--no-service"]);
    // A typed command goes as typed, wherever it sits among the flags.
    assert.deepEqual(handOffArgs(["--yes", "setup"], "setup", "setup"), ["--yes", "setup"]);
    assert.deepEqual(handOffArgs(["logs", "20"], "logs", "logs"), ["logs", "20"]);
  });

  it("removes the private Node install.sh put in <state>/node-runtime with the versions, and keeps the data", async () => {
    const layout = layoutFor();
    install2(layout);
    writeInstall(layout, { version: "2.0.0" });
    const node = path.join(nodeRuntimeDir(layout), "v26.14.0", "bin");
    fs.mkdirSync(node, { recursive: true });
    fs.writeFileSync(path.join(node, "node"), "#!/bin/sh\n", { mode: 0o755 });
    const plan = uninstallPlan(layout, {});
    assert.equal(plan.node, nodeRuntimeDir(layout));
    const said = [];
    await runUninstall({ layout, plan, say: (line) => said.push(line), confirm: async () => true, stop: async () => {}, removeService: async () => {}, home: path.join(scratch, "nohome") });
    assert.ok(said.includes(`  the Node OpenBots installed for itself, ${nodeRuntimeDir(layout)}`), said.join("\n"));
    assert.equal(fs.existsSync(nodeRuntimeDir(layout)), false);
    assert.ok(fs.existsSync(appPaths(layout).installFile), "the data stays");
    assert.equal(uninstallPlan(layoutFor(), {}).node, null, "none there: nothing to say");
  });

  it("after an uninstall without --purge nothing counts as installed (the next npx openbots offers setup)", async () => {
    const layout = layoutFor();
    install2(layout);
    writeInstall(layout, { version: "2.0.0" });
    await runUninstall({ layout, plan: uninstallPlan(layout, {}), say: () => {}, confirm: async () => true, stop: async () => {}, removeService: async () => {} });
    assert.equal(fs.existsSync(appPaths(layout).launcher), false);
    assert.equal(readInstall(layout).version, null);
  });
});

function install2(layout) {
  installVersion(layout, { sourceDir: fakePackage("2.0.0"), version: "2.0.0" });
  switchCurrent(layout, "2.0.0");
}

describe("setup.mjs helpers", () => {
  it("finds Claude Code and Codex where their installers put them, and in OpenBots' own folder where the app installs Claude Code", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-setup-cli-"));
    // The install dirs under this scratch home only: /opt/homebrew/bin and /usr/local/bin are the host's (a Mac with Homebrew's codex).
    const installDirs = CLI_INSTALL_DIRS.filter((dir) => !path.isAbsolute(dir));
    try {
      assert.equal(findProviderCli("codex", { pathValue: "/usr/bin:/bin", home, installDirs }), null);
      const codex = path.join(home, ".local", "bin", "codex");
      fs.mkdirSync(path.dirname(codex), { recursive: true });
      fs.writeFileSync(codex, "#!/bin/sh\n", { mode: 0o755 });
      assert.equal(findProviderCli("codex", { pathValue: "/usr/bin:/bin", home, installDirs }), codex, "an install after this shell read its PATH is still found");
      const root = path.join(home, "state");
      const claude = path.join(root, "cli", "bin", "claude");
      assert.equal(findProviderCli("claude", { pathValue: "/usr/bin:/bin", home, root, installDirs }), null);
      fs.mkdirSync(path.dirname(claude), { recursive: true });
      fs.writeFileSync(claude, "#!/bin/sh\n", { mode: 0o755 });
      assert.equal(findProviderCli("claude", { pathValue: "/usr/bin:/bin", home, root, installDirs }), claude, "the copy Connect Claude installed");
      assert.equal(findProviderCli("claude", { pathValue: "/usr/bin:/bin", home, installDirs }), null, "only with the state dir named");
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  it("says in one line which of Claude Code and Codex it found, and never sends a newcomer to a terminal for the one it didn't", () => {
    assert.deepEqual(providerLine({ claude: true, claudeVersion: "2.1.335", codex: true, signedIn: true }), { mark: "✓", text: "2.1.335 found, and Codex, signed in" });
    assert.deepEqual(providerLine({ claude: true, claudeVersion: "2.1.335", signedIn: null }), { mark: "✓", text: "2.1.335 found" });
    assert.deepEqual(providerLine({ claude: true, signedIn: false }), { mark: "-", text: "found, not signed in yet: the first screen signs you in" });
    const none = providerLine({ claude: false });
    assert.deepEqual(none, { mark: "-", text: "not on this computer yet: the first screen installs it for you" });
    assert.match(providerLine({ claude: false, codex: true }).text, /\(Codex is\)/);
    // Missing sandbox tools make the server's check say "not signed in" (Claude won't start without them): not said as a sign-in.
    assert.deepEqual(providerLine({ claude: true, claudeVersion: "2.1.346", signedIn: false, sandboxReady: false }), { mark: "✓", text: "2.1.346 found" });
    assert.deepEqual(providerLine({ claude: true, signedIn: true, sandboxReady: false }), { mark: "✓", text: "found, signed in" });
    for (const line of [none, providerLine({ claude: true, signedIn: false })]) assert.doesNotMatch(line.text, /curl|install\.sh|npm install|\/login|CLAUDE_CONFIG_DIR/);
  });

  it("the missing-sandbox row names the guide by an address a person can open", () => {
    assert.match(SANDBOX_GUIDE_URL, /^https:\/\/github\.com\/[^/]+\/open-bots\/blob\/main\/docs\/guide\/sandbox-without-root\.md$/);
    assert.ok(fs.existsSync(path.join(import.meta.dirname, "..", "..", "..", "docs", "guide", "sandbox-without-root.md")), "the guide the address names is in the repo");
  });

  it("the download line counts megabytes, and a busy port is one sentence", () => {
    assert.equal(downloadWords({ received: 96_468_992, total: 182_979_396 }), "92 of 175 MB");
    assert.equal(downloadWords({ received: 5_000_000, total: null }), "5 MB");
    assert.equal(downloadWords({ received: 10, total: 1000 }), "1 of 1 MB");
    assert.equal(busyPortSentence("Port 4773 (the server; pid 12, python3) is in use by another program. Pick free ports with --port, --web-port and --control-port (or OPEN_BOTS_SERVER_PORT)."), "Port 4773 (the server; pid 12, python3) is in use by another program.");
  });

  it("redraws the progress line only when what it shows changes (mac-pass: 19,666 redraws for 143 values)", () => {
    const written = [];
    const row = liveLine((text) => written.push(text));
    const total = 143_000_000;
    // A download's progress comes once per 64 KB chunk or so: thousands of calls, 143 different lines.
    for (let received = 0; received <= total; received += 7_270) row.show(`  … Server          downloading ${downloadWords({ received, total })}`);
    const shown = new Set(written);
    assert.equal(written.length, shown.size, "never the same line twice in a row");
    assert.ok(written.length <= 145, `${written.length} redraws`);
    assert.ok(written.every((text) => text.startsWith("\r\x1b[2K")));
    row.clear();
    row.clear();
    assert.equal(written.filter((text) => text === "\r\x1b[2K").length, 1, "cleared once");
    assert.equal(row.show("  … Server          getting it ready"), true, "shown again after a clear");
  });

  it("says a Codex too old for Codex Bots is too old and how to update it, instead of counting it as found", () => {
    assert.equal(codexSetupNote("codex-cli 0.144.3"), "Codex 0.144.3 is too old for Bots: they need Codex 0.166.0 or newer: update Codex (`npm install -g @openai/codex`, or the way you installed it), then run setup again. Claude Bots are not affected");
    for (const line of ["codex-cli 0.166.0", "codex-cli 0.175.0", "codex-cli 1.0.0", null, "no number here"]) assert.equal(codexSetupNote(line), null, String(line));
  });

  it("picks the distro's sandbox packages, and none on Amazon Linux 2", () => {
    const has = (tools) => (tool) => tools.includes(tool);
    assert.equal(sandboxPackagesCommand({ ID: "amzn", VERSION_ID: "2" }, has(["yum"])), null);
    assert.deepEqual(sandboxPackagesCommand({ ID: "ubuntu", ID_LIKE: "debian" }, has(["apt-get"])), ["sudo", "apt-get", "install", "-y", "bubblewrap", "socat"]);
    assert.deepEqual(sandboxPackagesCommand({ ID: "amzn", VERSION_ID: "2023" }, has(["dnf", "yum"])).slice(0, 2), ["sudo", "dnf"]);
    assert.equal(sandboxPackagesCommand({ ID: "plan9" }, has([])), null);
  });

  it("a second run that changed nothing says so in one line, and never that it is all set while something needs the owner", () => {
    assert.equal(setupSummary({ check: false, changes: [], problems: 0 }), "Already set up and running: nothing changed.");
    const red = setupSummary({ check: false, changes: [], problems: 2 });
    assert.equal(red, "Nothing changed. 2 things still need you (above).");
    assert.doesNotMatch(red, /set up/);
    assert.equal(setupSummary({ check: false, changes: ["the command"], problems: 1 }), null, "a run that changed something says each change on its own row");
    assert.equal(setupSummary({ check: true, changes: [], problems: 0 }), "Checked only: nothing changed.");
    assert.equal(setupSummary({ check: true, changes: [], problems: 1 }), "Checked only: nothing changed. One thing needs you (above).");
  });

  it("compares versions and reads os-release", () => {
    assert.equal(newerVersion("0.4.1", "0.4.0"), true);
    assert.equal(newerVersion("0.4.0", "0.10.0"), false);
    assert.equal(newerVersion("0.4.0", "0.4.0"), false);
    assert.equal(newerVersion("0.4.0", "0.4.0-rc.1"), true);
    assert.deepEqual(osRelease('ID="amzn"\nVERSION_ID="2"\nPRETTY_NAME="Amazon Linux 2"\n'), { ID: "amzn", VERSION_ID: "2", PRETTY_NAME: "Amazon Linux 2" });
  });

  it("waits for the server's sign-in probe past a cached old answer, and takes signed in at once (QA MVP: Bedrock read \"not yet\")", () => {
    const asked = Date.parse("2026-10-20T10:00:00.000Z");
    const bots = (authStatus) => ({ configured: true, authenticated: authStatus === "authenticated", authStatus });
    assert.equal(probeSettled(bots("authenticated"), "2026-10-19T08:00:00.000Z", asked), true);
    assert.equal(probeSettled(bots("unauthenticated"), "2026-10-19T08:00:00.000Z", asked), false);
    assert.equal(probeSettled(bots("unauthenticated"), "2026-10-20T10:00:01.000Z", asked), true);
    assert.equal(probeSettled(bots("unknown"), "2026-10-20T10:00:01.000Z", asked), true);
    assert.equal(probeSettled(bots("unauthenticated"), null, asked), false);
    assert.equal(probeSettled({ configured: false, authenticated: false, authStatus: null }, "2026-10-20T10:00:01.000Z", asked), false);
  });
});

describe("setup.mjs: what stops setup is one sentence with its status word, before anything is downloaded", () => {
  const run = async (over) => {
    const lines = [];
    const calls = { installServer: 0, askYes: 0, startServer: 0 };
    const layout = resolveLayout({ dev: false, env: { ...process.env, OPEN_BOTS_HOME: path.join(scratch, `setup-${(counter += 1)}`), OPEN_BOTS_DEV: "0" } });
    const result = await runSetup({
      layout,
      version: "9.9.9",
      values: { "bin-dir": path.join(layout.root, "bin") },
      interactive: true,
      askYes: async () => ((calls.askYes += 1), true),
      ports: { t3: 4001, web: 4002, control: 4003 },
      portsProblem: async () => null,
      installServer: async () => ((calls.installServer += 1), { installed: true, version: "1.0.0", dir: path.join(layout.root, "runtime") }),
      startServer: async () => void (calls.startServer += 1),
      // Run from a package, setup installs itself first: never for real from a test.
      installSelf: async () => ({ changes: [], active: "9.9.9", shim: { conflict: null, file: path.join(layout.root, "bin", "openbots") } }),
      out: (line = "") => lines.push(line),
      ...over,
    });
    return { result, lines, calls };
  };

  it("a taken port stops it first: nothing downloaded, nothing asked, one sentence and PORT_BUSY", async () => {
    const { result, lines, calls } = await run({ portsProblem: async () => "Port 4001 (the server; pid 7, python3) is in use by another program. Pick free ports with --port, --web-port and --control-port." });
    assert.deepEqual(result.failure, { message: "Port 4001 (the server; pid 7, python3) is in use by another program.", word: "PORT_BUSY" });
    assert.equal(result.ok, false);
    assert.deepEqual(calls, { installServer: 0, askYes: 0, startServer: 0 });
    assert.deepEqual(lines, ["OpenBots 9.9.9"], "a person at a terminal reads the header, then the failure's two lines from the CLI");
  });

  // The packed launcher's own suite (package-e2e `suite`) is no checkout: the step is a checkout's.
  it("a checkout whose web app isn't built stops before the server: nothing downloaded or started, WEB_APP_MISSING", { skip: PACKAGED ? "the packed launcher is not a checkout" : false }, async () => {
    const { result, calls } = await run({ webBuilt: () => false });
    assert.deepEqual(result.failure, { message: "the web app isn't built in this checkout yet", word: "WEB_APP_MISSING" });
    assert.deepEqual(calls, { installServer: 0, askYes: 0, startServer: 0 });
  });

  it("a server that can't be installed is one sentence (its first line) with the error's own word, and nothing starts", async () => {
    const { result, calls } = await run({
      installServer: async () => {
        throw Object.assign(new Error("the archive is 12 bytes, the pinned one is 99: a truncated download or another file\n    at somewhere (file.mjs:1:1)"), { word: "HASH_MISMATCH" });
      },
    });
    assert.deepEqual(result.failure, { message: "The server couldn't be installed: the archive is 12 bytes, the pinned one is 99: a truncated download or another file", word: "HASH_MISMATCH" });
    assert.deepEqual([calls.askYes, calls.startServer], [0, 0]);
  });
});

describe("install.mjs: PAYLOAD matches what pack.mjs puts in a package", () => {
  // A file pack.mjs ships (and sums) that PAYLOAD doesn't copy makes every fresh install fail its
  // SHA256SUMS check ("the download is damaged; nothing was installed"): executor-pin.json did, once.
  it("every entry of pack.mjs `files` is in PAYLOAD", () => {
    const pack = fs.readFileSync(new URL("../../../scripts/pack.mjs", import.meta.url), "utf8");
    const files = /files:\s*\[([^\]]*)\]/.exec(pack)?.[1].match(/"[^"]+"/g)?.map((entry) => entry.slice(1, -1)) ?? [];
    assert.ok(files.length >= 8, "pack.mjs files list read");
    for (const entry of files) assert.ok(PAYLOAD.includes(entry), `${entry} is packed but not in PAYLOAD`);
  });

  // `update` runs the INSTALLED launcher's installVersion, which copies its own PAYLOAD and then
  // checks the new release's SHA256SUMS: a new top-level entry fails every update from an older
  // install the same way (alpha.10's top-level skills/ did, from alpha.9). New files go under src/.
  it("has no entry the launchers already installed don't copy", () => {
    const released = ["bin", "src", "sandbox-tools", "dist", "web", "t3-pin.json", "executor-pin.json", "package.json", "README.md", "SHA256SUMS"];
    for (const entry of PAYLOAD) assert.ok(released.includes(entry), `${entry} is new in PAYLOAD: an installed launcher won't copy it, so its update refuses`);
  });
});
