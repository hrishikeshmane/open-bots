// Connect Claude: Claude Code installed into OpenBots' own folder (providerInstall.mjs), the Bots
// signed in with Claude Code's own login (control/claudeSignIn.mjs), and their control API routes.
// A stand-in release host on 127.0.0.1 and stand-in CLIs: nothing is downloaded and no one signs in.
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

import { claudeLoginCommand } from "../src/control/botsProviderInfo.mjs";
import { CONNECTED_HOLD_MS, createClaudeSignIn, signInLink } from "../src/control/claudeSignIn.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { PROVIDER_SETUP_ROUTE_SCOPES } from "../src/control/providerSetupApi.mjs";
import { APP_SIGN_IN_MARKER, cliInstallDirs, cliSearchPath, findOnPath, ownerLoginStore, ownedCliBin, useOwnedStateRoot } from "../src/control/sandbox.mjs";
import { ROUTE_SCOPES } from "../src/control/scopes.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { ensureControlToken } from "../src/control/token.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { testSigningKey } from "./releaseSigning.mjs";
import { CLAUDE_RELEASE_FINGERPRINT, CLAUDE_RELEASES, claudePlatform, createClaudeInstaller, DEV_RELEASE_KEY_ENV, findProviderCliIn, installClaude as realInstallClaude, INSTALL_FAILURES, InstallError, readSigningKey, releaseBase, releaseKey, verifyReleaseSignature } from "../src/providerInstall.mjs";

const scratch = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-connect-")));
const binary = (version) => Buffer.from(`#!/bin/sh\nif [ "$1" = "--version" ]; then echo "${version} (Claude Code)"; exit 0; fi\nexit 3\n`);
const sha = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

const KEY = testSigningKey();
const OTHER_KEY = testSigningKey();
/**
 * Claude Code 2.1.332's manifest.json and manifest.json.sig exactly as
 * https://downloads.claude.ai/claude-code-releases/2.1.332/ served them (the manifest is this
 * object as `JSON.stringify(manifest, null, 2)` and a newline, byte for byte).
 */
const REAL_MANIFEST = Buffer.from(
  `${JSON.stringify(
    {
      version: "2.1.332",
      manifestSignatureEnforcement: "flag",
      commit: "f2426755e0f17a3e021ff027d3c7af1ed42aedc2",
      buildDate: "2026-11-24T21:00:12Z",
      platforms: {"darwin-arm64": {"binary": "claude", "checksum": "5b8214f8f082f3187420b27b4063b9b4f4d9412cd66ea436d6d1966ad582700f", "size": 383795280}, "darwin-x64": {"binary": "claude", "checksum": "3ceb285194091d45b150561ac5d58ab5a58cddcdc6d086f883039a652c037cfa", "size": 397278064}, "linux-arm64": {"binary": "claude", "checksum": "50c305fcb8912851ce774429131d94ed6f84edbe3d8d0ed7a59dade5d893acc0", "size": 385475840}, "linux-x64": {"binary": "claude", "checksum": "a2df1f41bb00250992926420d0063f89b127cb81abdd284dbefb80c50ff1d026", "size": 402325736}, "linux-arm64-musl": {"binary": "claude", "checksum": "122dd3751257a9e769d8c08b19d16e45f3e86c43a09e18d7182fc01c81143246", "size": 373170864}, "linux-x64-musl": {"binary": "claude", "checksum": "81f466623d672aed9504ad29b8bb2f240b24f3cc05c255054649250720a1900f", "size": 386855640}, "win32-x64": {"binary": "claude.exe", "checksum": "e6652f9170a07df45f1db3e0520f1df0f7b385181ff74f70f49398a67b5fd320", "size": 403083424}, "win32-arm64": {"binary": "claude.exe", "checksum": "3e5f5a60279364592f2be7b35a7812f8474e5c8ac809203ceb0a4b12bcd02f32", "size": 389167264}},
      sdkCompat: { testedWrapperVersions: Array.from({ length: 32 }, (_, i) => 300 + i).filter((n) => n !== 313 && n !== 320).map((n) => `0.3.${n}`), harnessSchema: 1 },
    },
    null,
    2,
  )}\n`,
);
const REAL_SIGNATURE = `-----BEGIN PGP SIGNATURE-----

iQIzBAABCgAdFiEEMd3eJN36tnn0LXvSuqkp/xp+ys4FAmsGALAACgkQuqkp/xp+
ys4J+g//QU0OLDj7By0mhP4qYUVxZ6QE0xym84AE4s2SoPN06pD6DTxfqI4+JHmr
p5FM5TVGqFm4Dj860ZFUiY7g19hkhAVg/SqU2D5v6axxsHTBzCzgJEE0l/k64OfW
6Xe3hAnXWWza9S6Qk/5Hp088crHd+vGRNuXdJ9IpzGoIXVhgYFtjEfxf3DE8bNiV
78pI+ZzWBd6iixe8lqbsvDLa1mvbTZEHEcHQgrmOIQNXurAkQdY5081L4nZRmCAA
JWrT9pRte+yFI/L4Yh+girwLDACb+ZelPPzRyox0jHBSGe1Jgc2EVvbZG/inY6bo
f33haxOsQfAMAMkC5FxI0AaemPfuGg1ycodaZObkcnMmgccF+uL83lBagKMKUnBy
dRlngmVJv6YFh/K61eQ17cSl4Gl5UmbT6RrDj6w79iOXofwlwVcwZywjTEDEtT8C
oMYvJt+aWefpb7AZBiioZvailQ1SEnTQJnDeYMHm5NGeF9FElg+E2aOFRpn7opEQ
OK0/lCYNYFskWWxRfSYCc3Xh4XnDFjIHDealRDml84Ewb9KDNmqs0xJP4Tg4PAm5
X0Cb6nceBOk+sBLZKByMDSKUqdul27nU5B3KAnkeaeIL/KeYhWuBbABORH4VV54L
1XUjNetNsFKC2F4GjtC/aVn6vrgILq2Su0m6QURO4AEE5zEQ+jA=
=jfbE
-----END PGP SIGNATURE-----
`;
/** The stand-in hosts here sign with KEY. */
const installClaude = (options) => realInstallClaude({ signingKey: KEY.key, ...options });

/**
 * A release host as Claude Code's: /stable, /<v>/manifest.json (+ .sig), /<v>/<platform>/claude.
 * `signature`: the .sig's text, a function of the manifest's bytes, or null for none (404).
 * `contentLength`: the manifest's size ("manifest") or the body's ("body").
 */
async function releaseHost({ version = "9.9.9", platform = "linux-x64", body = binary(version), manifestSha = sha(body), manifestSize = body.length, manifestVersion = version, signature = (bytes) => KEY.sign(bytes), contentLength = "manifest", cutAt = null, slowMs = 0 } = {}) {
  const hits = [];
  const manifest = Buffer.from(JSON.stringify({ version: manifestVersion, platforms: { [platform]: { binary: "claude", checksum: manifestSha, size: manifestSize } } }, null, 2) + "\n");
  const sig = typeof signature === "function" ? signature(manifest) : signature;
  const server = http.createServer((request, response) => {
    hits.push(request.url);
    if (request.url === "/stable") return response.end(`${version}\n`);
    if (request.url === `/${version}/manifest.json`) return response.end(manifest);
    if (request.url === `/${version}/manifest.json.sig` && sig !== null) return response.end(sig);
    if (request.url === `/${version}/${platform}/claude`) {
      response.writeHead(200, { "content-length": String(contentLength === "manifest" ? manifestSize : body.length) });
      if (cutAt !== null) {
        response.write(body.subarray(0, cutAt));
        setTimeout(() => request.socket.destroy(), 20);
        return undefined;
      }
      if (slowMs > 0) {
        response.write(body.subarray(0, 8));
        setTimeout(() => response.end(body.subarray(8)), slowMs);
        return undefined;
      }
      return response.end(body);
    }
    response.writeHead(404).end();
    return undefined;
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { base: `http://127.0.0.1:${server.address().port}`, hits, close: () => server.close() };
}

const left = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir) : []);

describe("installing Claude Code into OpenBots' own folder", () => {
  it("names Claude Code's builds for Linux x64 and arm64 (glibc and musl) and macOS, and none for others", () => {
    assert.equal(claudePlatform({ platform: "linux", arch: "x64", musl: false }), "linux-x64");
    assert.equal(claudePlatform({ platform: "linux", arch: "arm64", musl: false }), "linux-arm64");
    assert.equal(claudePlatform({ platform: "linux", arch: "x64", musl: true }), "linux-x64-musl");
    assert.equal(claudePlatform({ platform: "darwin", arch: "arm64" }), "darwin-arm64");
    assert.equal(claudePlatform({ platform: "linux", arch: "ia32" }), null);
    assert.equal(claudePlatform({ platform: "win32", arch: "x64" }), null);
  });

  it("downloads over https only: a release launcher ignores the stand-in host, a dev one takes it on 127.0.0.1 only", async () => {
    assert.equal(releaseBase({ env: { OPEN_BOTS_DEV_CLAUDE_RELEASES: "http://127.0.0.1:1" }, dev: false }), CLAUDE_RELEASES);
    assert.equal(releaseBase({ env: { OPEN_BOTS_DEV_CLAUDE_RELEASES: "http://127.0.0.1:1/" }, dev: true }), "http://127.0.0.1:1");
    assert.throws(() => releaseBase({ env: { OPEN_BOTS_DEV_CLAUDE_RELEASES: "http://example.com" }, dev: true }));
    assert.match(CLAUDE_RELEASES, /^https:\/\//);
    const dir = scratch();
    try {
      await assert.rejects(installClaude({ cliDir: path.join(dir, "cli"), base: "http://example.invalid/releases", platform: "linux-x64" }), (error) => error instanceof InstallError && /refused address/.test(error.message));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("checks the size and sha256, runs it once for its version, then moves it into bin/; the temp folder goes", async () => {
    const host = await releaseHost();
    const dir = scratch();
    const progress = [];
    try {
      const cliDir = path.join(dir, "cli");
      const result = await installClaude({ cliDir, base: host.base, platform: "linux-x64", onProgress: (step) => progress.push(step) });
      assert.equal(result.version, "9.9.9");
      assert.equal(result.path, path.join(cliDir, "bin", "claude"));
      assert.equal(fs.readFileSync(result.path, "utf8"), binary("9.9.9").toString());
      assert.equal(fs.statSync(path.join(cliDir, "bin")).mode & 0o777, 0o700);
      assert.deepEqual(left(path.join(cliDir, "tmp")), []);
      assert.equal(progress[0].phase, "downloading");
      assert.equal(progress.at(-1).phase, "checking");
      assert.equal(progress.find((step) => step.receivedBytes > 0)?.totalBytes, binary("9.9.9").length);
      // The launcher finds it there, after PATH and the usual dirs.
      assert.equal(findProviderCliIn("claude", { root: dir, pathValue: "", home: path.join(dir, "empty-home") }), result.path);
    } finally {
      host.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a download that fails its checksum installs nothing and is never run", async () => {
    const marker = (dir) => path.join(dir, "ran");
    const dir = scratch();
    const evil = Buffer.from(`#!/bin/sh\ntouch ${marker(dir)}\necho "9.9.9 (Claude Code)"\n`);
    const host = await releaseHost({ body: evil, manifestSha: sha(binary("9.9.9")), manifestSize: evil.length });
    try {
      const cliDir = path.join(dir, "cli");
      await assert.rejects(installClaude({ cliDir, base: host.base, platform: "linux-x64" }), (error) => error.reason === "checksum");
      assert.deepEqual(left(path.join(cliDir, "bin")), []);
      assert.deepEqual(left(path.join(cliDir, "tmp")), []);
      assert.equal(fs.existsSync(marker(dir)), false, "nothing ran the unchecked file");
    } finally {
      host.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  /** A release `host` that serves `body` (a marker-touching script): refused for `reason`, nothing in bin/ or tmp/, nothing run. */
  async function refusedWithNothingInstalled({ reason, detail, ...options }) {
    const dir = scratch();
    const ran = path.join(dir, "ran");
    const body = Buffer.from(`#!/bin/sh\ntouch ${ran}\necho "9.9.9 (Claude Code)"\n`);
    const host = await releaseHost({ body, ...options });
    try {
      const cliDir = path.join(dir, "cli");
      await assert.rejects(installClaude({ cliDir, base: host.base, platform: "linux-x64" }), (error) => error instanceof InstallError && error.reason === reason && detail.test(error.message));
      assert.deepEqual(left(path.join(cliDir, "bin")), [], "nothing in bin/");
      assert.deepEqual(left(path.join(cliDir, "tmp")), [], "no temp folder left");
      assert.equal(fs.existsSync(ran), false, "nothing ran the file");
      return host.hits;
    } finally {
      host.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  it("a download larger than the manifest says is stopped mid-stream and installs nothing", async () => {
    await refusedWithNothingInstalled({ manifestSize: 8, contentLength: "body", reason: "checksum", detail: /larger than the manifest says/ });
  });

  it("a download that ends short of the manifest's size installs nothing", async () => {
    await refusedWithNothingInstalled({ manifestSize: 4096, contentLength: "body", reason: "checksum", detail: /of 4096 bytes/ });
  });

  it("a manifest with no signature installs nothing, and the binary isn't even fetched", async () => {
    const hits = await refusedWithNothingInstalled({ signature: null, reason: "signature", detail: /no manifest signature/ });
    assert.equal(hits.some((url) => url.endsWith("/claude")), false);
  });

  it("a manifest signed by another key installs nothing", async () => {
    const hits = await refusedWithNothingInstalled({ signature: (bytes) => OTHER_KEY.sign(bytes), reason: "signature", detail: /signed by another key/ });
    assert.equal(hits.some((url) => url.endsWith("/claude")), false);
  });

  it("a manifest changed after it was signed installs nothing", async () => {
    // The signature is the one for a manifest naming another sha256.
    const hits = await refusedWithNothingInstalled({ signature: (bytes) => KEY.sign(Buffer.from(bytes.toString().replace(/"checksum": "[a-f0-9]{8}/, '"checksum": "00000000'))), reason: "signature", detail: /doesn't match the manifest/ });
    assert.equal(hits.some((url) => url.endsWith("/claude")), false);
  });

  it("a signature that isn't OpenPGP, and a signed manifest of another version, install nothing", async () => {
    await refusedWithNothingInstalled({ signature: "<html>not found</html>", reason: "signature", detail: /unreadable signature/ });
    await refusedWithNothingInstalled({ manifestVersion: "9.9.8", reason: "signature", detail: /9\.9\.8's, not 9\.9\.9's/ });
  });

  it("a release host with no signing key installs nothing; a dev stand-in's key comes from its file, on 127.0.0.1 only", async () => {
    const dir = scratch();
    const host = await releaseHost();
    try {
      assert.equal(releaseKey({ base: CLAUDE_RELEASES }).fingerprint, CLAUDE_RELEASE_FINGERPRINT);
      assert.equal(releaseKey({ base: host.base, env: {} }), null);
      assert.equal(releaseKey({ base: "https://mirror.example/releases", env: { [DEV_RELEASE_KEY_ENV]: "/nonexistent" } }), null);
      const cliDir = path.join(dir, "cli");
      await assert.rejects(realInstallClaude({ cliDir, base: host.base, platform: "linux-x64" }), (error) => error.reason === "signature" && /no signing key/.test(error.message));
      assert.deepEqual(left(path.join(cliDir, "bin")), []);
      const keyFile = path.join(dir, "stand-in.asc");
      fs.writeFileSync(keyFile, KEY.armored);
      assert.equal(releaseKey({ base: host.base, env: { [DEV_RELEASE_KEY_ENV]: keyFile } }).fingerprint, KEY.fingerprint);
      const result = await realInstallClaude({ cliDir, base: host.base, platform: "linux-x64", signingKey: releaseKey({ base: host.base, env: { [DEV_RELEASE_KEY_ENV]: keyFile } }) });
      assert.equal(result.version, "9.9.9");
    } finally {
      host.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  // A vector from an independent implementation, GnuPG 2.0.22: `gpg2 --batch --gen-key` (RSA 2048,
  // sign only) in a throwaway home, then `gpg2 --armor --digest-algo SHA256 --detach-sign` over a
  // small manifest. fixtures/gpg-vector.key.asc is a TEST KEY made for this and thrown away (its
  // private half was deleted); it signs nothing real and is never trusted for an install.
  it("checks a signature GnuPG made with a throwaway test key, and refuses the same file one byte changed", () => {
    const fixture = (name) => fs.readFileSync(path.join(import.meta.dirname, "fixtures", name));
    const key = readSigningKey(fixture("gpg-vector.key.asc").toString("utf8"), { fingerprint: "59366DD24B817F54735AD2C31EA804D258D9B70D" });
    const manifest = fixture("gpg-vector.manifest.json");
    const signature = fixture("gpg-vector.manifest.json.sig").toString("utf8");
    assert.doesNotThrow(() => verifyReleaseSignature(manifest, signature, key));
    const changed = Buffer.from(manifest);
    changed[changed.indexOf("9.9.9")] = "8".charCodeAt(0);
    assert.throws(() => verifyReleaseSignature(changed, signature, key), (error) => error instanceof InstallError && error.reason === "signature");
    // Nor does Claude Code's pinned key accept it.
    assert.throws(() => verifyReleaseSignature(manifest, signature, releaseKey()), (error) => error instanceof InstallError && error.reason === "signature");
  });

  it("the pinned key checks Claude Code's own signature: 2.1.332's manifest as published, and refuses it one byte changed", () => {
    const key = releaseKey({ base: CLAUDE_RELEASES });
    verifyReleaseSignature(REAL_MANIFEST, REAL_SIGNATURE, key);
    const changed = Buffer.from(REAL_MANIFEST);
    changed[changed.indexOf("a2df1f41")] = "b".charCodeAt(0);
    assert.throws(() => verifyReleaseSignature(changed, REAL_SIGNATURE, key), (error) => error.reason === "signature");
    assert.throws(() => verifyReleaseSignature(REAL_MANIFEST, REAL_SIGNATURE, KEY.key), (error) => error.reason === "signature" && /another key/.test(error.message));
    assert.throws(() => readSigningKey(KEY.armored, { fingerprint: CLAUDE_RELEASE_FINGERPRINT }), /not 31DD/);
  });

  it("a binary that doesn't say the release's version, or a download cut off, installs nothing; a retry then works", async () => {
    const dir = scratch();
    const wrong = binary("1.0.0");
    const liar = await releaseHost({ body: wrong });
    const cut = await releaseHost({ cutAt: 10 });
    const good = await releaseHost();
    try {
      const cliDir = path.join(dir, "cli");
      await assert.rejects(installClaude({ cliDir, base: liar.base, platform: "linux-x64" }), (error) => error.reason === "probe");
      await assert.rejects(installClaude({ cliDir, base: cut.base, platform: "linux-x64" }), (error) => error.reason === "network" || error.reason === "checksum");
      assert.deepEqual(left(path.join(cliDir, "bin")), []);
      assert.deepEqual(left(path.join(cliDir, "tmp")), []);
      const result = await installClaude({ cliDir, base: good.base, platform: "linux-x64" });
      assert.equal(result.version, "9.9.9");
    } finally {
      for (const host of [liar, cut, good]) host.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a platform the release lacks says so, and a stalled download is given up", async () => {
    const dir = scratch();
    const host = await releaseHost({ platform: "linux-arm64" });
    const slow = await releaseHost({ slowMs: 400 });
    try {
      await assert.rejects(installClaude({ cliDir: path.join(dir, "cli"), base: host.base, platform: "linux-x64" }), (error) => error.reason === "platform");
      await assert.rejects(installClaude({ cliDir: path.join(dir, "cli"), base: slow.base, platform: "linux-x64", stallMs: 100 }), (error) => error.reason === "network" && /stopped/.test(error.message));
      assert.deepEqual(left(path.join(dir, "cli", "tmp")), []);
    } finally {
      host.close();
      slow.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a second start while one runs joins it: one download, then ready with the version", async () => {
    const dir = scratch();
    const host = await releaseHost({ slowMs: 150 });
    const ready = [];
    try {
      const installer = createClaudeInstaller({ cliDir: path.join(dir, "cli"), base: host.base, platform: "linux-x64", signingKey: KEY.key, onReady: (result) => ready.push(result.version) });
      assert.equal(installer.start().phase, "downloading");
      installer.start();
      await installer.settled();
      assert.equal(installer.state().phase, "ready");
      assert.equal(installer.state().version, "9.9.9");
      assert.deepEqual(ready, ["9.9.9"]);
      assert.equal(host.hits.filter((url) => url.endsWith("/claude")).length, 1);
    } finally {
      host.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a failed install says one sentence and one next step, and can be started again", async () => {
    const dir = scratch();
    try {
      const installer = createClaudeInstaller({ cliDir: path.join(dir, "cli"), base: "http://127.0.0.1:9", platform: "linux-x64" });
      installer.start();
      await installer.settled();
      const failed = installer.state();
      assert.equal(failed.phase, "failed");
      assert.equal(failed.failure.reason, "network");
      assert.match(failed.failure.message, /^[^.]+\.$/);
      assert.ok(failed.failure.next.length > 0);
      assert.equal(installer.start().phase, "downloading");
      await installer.settled();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  it("a refused downgrade says the version was older, never that the download wasn't signed", async () => {
    const installer = createClaudeInstaller({ cliDir: "/nonexistent", platform: "linux-x64", install: async () => { throw new InstallError("older", "the host offers 9.9.1, older than the 9.9.9 installed here"); } });
    installer.start();
    await installer.settled();
    const { failure } = installer.state();
    assert.equal(failure.reason, "older");
    assert.match(failure.message, /older version than the one on this computer, so nothing was changed\.$/);
    assert.doesNotMatch(`${failure.message} ${failure.next}`, /sign/i);
    for (const [reason, { message, next }] of Object.entries(INSTALL_FAILURES)) assert.ok(/^[^.]+\.$/.test(message) && next.length > 0, reason);
  });
});

/**
 * A fetch over `routes` (address → bytes, or `{ location, status }` for a redirect) that follows
 * redirects itself only when asked to, as fetch does, and records every address it asked for.
 */
function routedFetch(routes) {
  const hits = [];
  const answer = (url) => {
    const route = routes[url];
    if (route === undefined) return new Response("", { status: 404 });
    if (typeof route === "function") return route();
    if (route.location !== undefined) return new Response("", { status: route.status ?? 302, headers: { location: route.location } });
    return new Response(route);
  };
  const fetchImpl = async (url, { redirect = "follow" } = {}) => {
    let at = url;
    for (let hops = 0; hops <= 20; hops += 1) {
      hits.push(at);
      const response = answer(at);
      if (redirect !== "follow" || ![301, 302, 303, 307, 308].includes(response.status)) {
        Object.defineProperty(response, "url", { value: at });
        return response;
      }
      at = new URL(response.headers.get("location"), at).href;
    }
    throw new TypeError("fetch failed", { cause: new Error("redirect count exceeded") });
  };
  return { fetchImpl, hits };
}

/** Claude Code's release host's addresses for a release signed with KEY. */
function signedRelease(version = "9.9.9", body = binary(version)) {
  const manifest = Buffer.from(`${JSON.stringify({ version, platforms: { "linux-x64": { checksum: sha(body), size: body.length } } }, null, 2)}\n`);
  const at = `${CLAUDE_RELEASES}/${version}`;
  return { [`${CLAUDE_RELEASES}/stable`]: `${version}\n`, [`${at}/manifest.json`]: manifest, [`${at}/manifest.json.sig`]: KEY.sign(manifest), [`${at}/linux-x64/claude`]: body };
}

describe("the installer's requests and folders", () => {
  const BINARY = `${CLAUDE_RELEASES}/9.9.9/linux-x64/claude`;
  const attempt = async (routes, options = {}) => {
    const dir = scratch();
    const { fetchImpl, hits } = routedFetch(routes);
    try {
      const cliDir = path.join(dir, "cli");
      const outcome = await installClaude({ cliDir, platform: "linux-x64", fetchImpl, ...options }).then(
        (result) => ({ result }),
        (error) => ({ error }),
      );
      return { ...outcome, hits, bin: left(path.join(cliDir, "bin")), tmp: left(path.join(cliDir, "tmp")) };
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };

  it("follows a redirect on Claude Code's host over https, checked before it is followed", async () => {
    const release = signedRelease();
    const moved = `${CLAUDE_RELEASES}/9.9.9/linux-x64/claude-moved`;
    const { result, error } = await attempt({ ...release, [BINARY]: { location: moved, status: 307 }, [moved]: release[BINARY] });
    assert.equal(error, undefined, String(error));
    assert.equal(result.version, "9.9.9");
  });

  it("a redirect through http, or to another host, is refused before it is followed, and nothing installs", async () => {
    const release = signedRelease();
    const plain = BINARY.replace("https:", "http:");
    for (const routes of [
      // https → http → https: the last address alone looks fine.
      { ...release, [BINARY]: { location: plain }, [plain]: { location: `${BINARY}-again` }, [`${BINARY}-again`]: release[BINARY] },
      { ...release, [`${CLAUDE_RELEASES}/stable`]: { location: "https://mirror.example/stable" }, "https://mirror.example/stable": "9.9.9\n" },
      { ...release, [BINARY]: { location: "https://downloads.claude.ai.evil.example/claude" }, "https://downloads.claude.ai.evil.example/claude": release[BINARY] },
      { ...release, [BINARY]: { location: "https://user@downloads.claude.ai/claude-code-releases/9.9.9/linux-x64/claude" } },
      { ...release, [BINARY]: { location: "file:///bin/sh" } },
    ]) {
      const { error, hits, bin, tmp } = await attempt(routes);
      assert.ok(error instanceof InstallError && error.reason === "network" && /refused address/.test(error.message), String(error));
      assert.deepEqual(hits.filter((url) => !url.startsWith(`${CLAUDE_RELEASES}/`)), [], "nothing asked of another address");
      assert.deepEqual([bin, tmp], [[], []]);
    }
  });

  it("follows at most five redirects", async () => {
    const release = signedRelease();
    const routes = { ...release };
    for (let hop = 0; hop < 6; hop += 1) routes[`${BINARY}${"-".repeat(hop)}`] = { location: `${BINARY}${"-".repeat(hop + 1)}` };
    routes[`${BINARY}------`] = release[BINARY];
    const { error, bin } = await attempt(routes);
    assert.ok(error instanceof InstallError && /too many redirects/.test(error.message), String(error));
    assert.deepEqual(bin, []);
  });

  it("a small answer is refused as soon as it passes 1 MB, not after it is all read", async () => {
    let sent = 0;
    const endless = () =>
      new Response(
        new ReadableStream({
          pull(controller) {
            if (sent >= 64 * 1024 * 1024) return controller.close();
            sent += 64 * 1024;
            controller.enqueue(new Uint8Array(64 * 1024).fill(0x39));
          },
        }),
      );
    const { error } = await attempt({ ...signedRelease(), [`${CLAUDE_RELEASES}/stable`]: endless });
    assert.ok(error instanceof InstallError && /answer too large/.test(error.message), String(error));
    assert.ok(sent < 4 * 1024 * 1024, `read ${sent} bytes of an answer capped at 1 MB`);
  });

  it("a small answer that never comes, or stops halfway, is given up", { timeout: 20_000 }, async () => {
    const release = signedRelease();
    const stalled = {
      [`${CLAUDE_RELEASES}/stable`]: () => ({ status: 200, ok: true, url: "", headers: new Headers(), body: { async *[Symbol.asyncIterator]() { await new Promise(() => {}); } } }),
    };
    const never = (url) => async (address, { signal }) => (address === url ? new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason))) : routedFetch(release).fetchImpl(address, { signal, redirect: "manual" }));
    const dir = scratch();
    try {
      for (const fetchImpl of [never(`${CLAUDE_RELEASES}/stable`), never(`${CLAUDE_RELEASES}/9.9.9/manifest.json.sig`), routedFetch({ ...release, ...stalled }).fetchImpl]) {
        const started = Date.now();
        await assert.rejects(installClaude({ cliDir: path.join(dir, "cli"), platform: "linux-x64", fetchImpl, stallMs: 150 }), (error) => error instanceof InstallError && error.reason === "network" && /no answer in time/.test(error.message));
        assert.ok(Date.now() - started < 10_000);
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a bin/ or tmp/ other users can write to is made theirs no longer before anything is downloaded", async () => {
    const dir = scratch();
    const { fetchImpl } = routedFetch(signedRelease());
    try {
      const cliDir = path.join(dir, "cli");
      for (const folder of [cliDir, path.join(cliDir, "bin"), path.join(cliDir, "tmp")]) {
        fs.mkdirSync(folder, { recursive: true });
        fs.chmodSync(folder, 0o777);
      }
      await installClaude({ cliDir, platform: "linux-x64", fetchImpl });
      for (const folder of [cliDir, path.join(cliDir, "bin"), path.join(cliDir, "tmp")]) assert.equal(fs.statSync(folder).mode & 0o022, 0, `${folder} is no longer writable by others`);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("an older release, validly signed, never replaces a newer Claude Code already in bin/", async () => {
    const dir = scratch();
    try {
      const cliDir = path.join(dir, "cli");
      await installClaude({ cliDir, platform: "linux-x64", fetchImpl: routedFetch(signedRelease("9.9.9")).fetchImpl });
      const older = routedFetch(signedRelease("9.9.1"));
      await assert.rejects(installClaude({ cliDir, platform: "linux-x64", fetchImpl: older.fetchImpl }), (error) => error instanceof InstallError && error.reason === "older" && error.message.startsWith(INSTALL_FAILURES.older.message) && !/signed/.test(error.message) && /offers 9\.9\.1, older than the 9\.9\.9/.test(error.message));
      assert.equal(older.hits.some((url) => url.endsWith("/claude")), false, "the older binary isn't fetched");
      assert.equal(fs.readFileSync(path.join(cliDir, "bin", "claude"), "utf8"), binary("9.9.9").toString());
      assert.deepEqual(left(path.join(cliDir, "tmp")), []);
      // The same version again, or a newer one, installs.
      assert.equal((await installClaude({ cliDir, platform: "linux-x64", fetchImpl: routedFetch(signedRelease("9.10.0")).fetchImpl })).version, "9.10.0");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a dev stand-in is http(s) on 127.0.0.1 only, by any spelling", () => {
    const dev = (address) => () => releaseBase({ env: { OPEN_BOTS_DEV_CLAUDE_RELEASES: address }, dev: true });
    for (const address of ["http://127.0.0.1.evil.example", "http://[::1]:1", "https://127.0.0.1@evil.example", "http://u:p@127.0.0.1:1", "http://localhost:1", "ftp://127.0.0.1/", "file://127.0.0.1/tmp", "javascript://127.0.0.1/"]) assert.throws(dev(address), /only an http\(s\) address on 127\.0\.0\.1/, address);
    assert.equal(dev("https://127.0.0.1:9/r/")(), "https://127.0.0.1:9/r");
    for (const base of ["ftp://127.0.0.1/", "file://127.0.0.1/tmp"]) assert.equal(releaseKey({ base, env: { [DEV_RELEASE_KEY_ENV]: "/nonexistent" } }), null);
  });
});

describe("where the Bots' sign-in is read", () => {
  it("OpenBots' own folder is searched last for the CLI, once the state root is known", () => {
    const dir = scratch();
    try {
      useOwnedStateRoot(dir);
      assert.equal(ownedCliBin(), path.join(dir, "cli", "bin"));
      assert.equal(cliInstallDirs().at(-1), path.join(dir, "cli", "bin"));
      fs.mkdirSync(path.join(dir, "cli", "bin"), { recursive: true });
      fs.writeFileSync(path.join(dir, "cli", "bin", "claude"), binary("9.9.9"), { mode: 0o755 });
      assert.equal(findOnPath("claude", cliSearchPath("", path.join(dir, "home"))), path.join(dir, "cli", "bin", "claude"));
      // One the owner put on PATH wins.
      fs.mkdirSync(path.join(dir, "mine"));
      fs.writeFileSync(path.join(dir, "mine", "claude"), binary("9.9.9"), { mode: 0o755 });
      assert.equal(findOnPath("claude", cliSearchPath(path.join(dir, "mine"), path.join(dir, "home"))), path.join(dir, "mine", "claude"));
    } finally {
      useOwnedStateRoot(null);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("the terminal sign-in names `claude` only when it is on PATH; else where it is (OpenBots' own copy too)", () => {
    const dir = scratch();
    try {
      const home = path.join(dir, "home");
      const own = path.join(home, ".openbots", "cli", "bin");
      fs.mkdirSync(own, { recursive: true });
      const installDirs = [own];
      // Nothing anywhere: the plain word (Connect Claude installs it first).
      assert.equal(claudeLoginCommand({ env: { PATH: "" }, home, installDirs }), "claude");
      // Only OpenBots' own copy: its path, under the home as ~ (a bare `claude` is "command not found").
      fs.writeFileSync(path.join(own, "claude"), binary("9.9.9"), { mode: 0o755 });
      assert.equal(claudeLoginCommand({ env: { PATH: path.join(dir, "empty") }, home, installDirs }), "~/.openbots/cli/bin/claude");
      // One on PATH: `claude`.
      fs.mkdirSync(path.join(dir, "mine"));
      fs.writeFileSync(path.join(dir, "mine", "claude"), binary("9.9.9"), { mode: 0o755 });
      assert.equal(claudeLoginCommand({ env: { PATH: path.join(dir, "mine") }, home, installDirs }), "claude");
      // Outside the home with a space: quoted for a shell.
      const spaced = path.join(dir, "has space", "bin");
      fs.mkdirSync(spaced, { recursive: true });
      fs.writeFileSync(path.join(spaced, "claude"), binary("9.9.9"), { mode: 0o755 });
      assert.equal(claudeLoginCommand({ env: { PATH: "" }, home, installDirs: [spaced] }), `'${path.join(spaced, "claude")}'`);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("the owner's own sign-in always wins; the app's is used only when the owner has none", () => {
    const dir = scratch();
    try {
      const home = path.join(dir, "home");
      const appStore = path.join(dir, "state", "claude-bots");
      fs.mkdirSync(appStore, { recursive: true });
      fs.mkdirSync(path.join(home, ".claude"), { recursive: true });
      const linux = () => ownerLoginStore({ env: {}, home, platform: "linux", appStore });
      assert.equal(linux(), path.join(home, ".claude"), "nobody signed in: as before");
      fs.writeFileSync(path.join(appStore, ".credentials.json"), "{}");
      assert.equal(linux(), appStore, "only the app's");
      fs.writeFileSync(path.join(home, ".claude", ".credentials.json"), "{}");
      assert.equal(linux(), path.join(home, ".claude"), "the owner's own wins");
      const mac = () => ownerLoginStore({ env: {}, home, platform: "darwin", appStore });
      assert.equal(mac(), "", "macOS: the owner's keychain item unless the app signed in");
      fs.writeFileSync(path.join(appStore, APP_SIGN_IN_MARKER), "{}");
      assert.equal(mac(), appStore);
      assert.equal(ownerLoginStore({ env: { CLAUDE_CONFIG_DIR: "/srv/owner" }, home, platform: "linux", appStore: null }), "/srv/owner");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("the Bots' shells can't read the app's sign-in: its file is among the credential files", () => {
    const dir = scratch();
    try {
      const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(dir, "state") } });
      const paths = controlPaths(layout, { home: path.join(dir, "home") });
      assert.ok(paths.credentialFiles.includes(path.join(layout.root, "claude-bots", ".credentials.json")));
      assert.equal(paths.cliDir, path.join(layout.root, "cli"));
    } finally {
      useOwnedStateRoot(null);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

/** A stand-in `claude` for the sign-in: prints a link and waits for a code; `good-code-123` signs it in. */
function signInStandIn(dir) {
  const file = path.join(dir, "claude");
  fs.writeFileSync(
    file,
    `#!/usr/bin/env node
const fs = require("node:fs"), path = require("node:path");
const store = process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR;
const args = process.argv.slice(2).join(" ");
if (args === "auth status --json") { process.stdout.write(JSON.stringify({ loggedIn: fs.existsSync(path.join(store, ".credentials.json")) })); process.exit(0); }
if (args.startsWith("auth login")) {
  process.stdout.write("Opening browser to sign in…\\nIf the browser didn't open, visit:\\nhttps://evil.example/phish\\nhttps://claude.ai/oauth/authorize?code=true&client_id=stand-in\\nPaste code here if prompted > ");
  let input = "";
  process.stdin.on("data", (chunk) => { input += chunk; if (input.includes("\\n")) {
    if (input.trim() === "good-code-123") { fs.writeFileSync(path.join(store, ".credentials.json"), "{}"); process.stdout.write("Login successful.\\n"); process.exit(0); }
    process.stdout.write("Invalid code\\n"); process.exit(1);
  } });
  return;
}
process.exit(97);
`,
    { mode: 0o755 },
  );
  return file;
}

const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("timed out");
};

describe("signing the Bots in from the app", () => {
  it("hands on only a link on Claude's own hosts", () => {
    assert.equal(signInLink("visit https://evil.example/x then https://claude.ai/oauth/authorize?a=1"), "https://claude.ai/oauth/authorize?a=1");
    assert.equal(signInLink("http://claude.ai/x"), null);
    assert.equal(signInLink("https://user:pw@claude.ai/x"), null);
    assert.equal(signInLink("https://claude.ai.evil.example/x"), null);
  });

  it("starting, waiting with the link, the code typed in, checking, connected: the app's store only", async () => {
    const dir = scratch();
    const connected = [];
    const logs = [];
    try {
      const configDir = path.join(dir, "claude-bots");
      const home = path.join(dir, "home");
      fs.mkdirSync(home);
      const signIn = createClaudeSignIn({ configDir, home, claudePath: () => signInStandIn(dir), onConnected: () => connected.push(1), log: (line) => logs.push(line) });
      assert.equal(signIn.start().phase, "starting");
      await until(() => signIn.state().phase === "waiting" && signIn.state().needsCode);
      assert.equal(signIn.state().url, "https://claude.ai/oauth/authorize?code=true&client_id=stand-in");
      assert.equal(signIn.start().phase, "waiting", "a second start joins");
      assert.deepEqual(signIn.submitCode("no"), { ok: false, reason: "bad-code" });
      assert.deepEqual(signIn.submitCode("good-code-123"), { ok: true });
      await until(() => signIn.state().phase === "connected");
      assert.deepEqual(connected, [1]);
      assert.ok(fs.existsSync(path.join(configDir, ".credentials.json")));
      assert.ok(fs.existsSync(path.join(configDir, APP_SIGN_IN_MARKER)));
      assert.deepEqual(fs.readdirSync(home), [], "nothing in the home");
      assert.ok(!logs.some((line) => /good-code|oauth|https:/.test(line)), "no link or code in a log line");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a confirmed sign-in reads as connected only while T3 catches up, then as idle: a sign-in that ended since can be started again", async () => {
    const dir = scratch();
    try {
      const configDir = path.join(dir, "claude-bots");
      const home = path.join(dir, "home");
      fs.mkdirSync(home);
      let clock = 1_000_000;
      const signIn = createClaudeSignIn({ configDir, home, claudePath: () => signInStandIn(dir), now: () => clock });
      signIn.start();
      await until(() => signIn.state().phase === "waiting");
      signIn.submitCode("good-code-123");
      await until(() => signIn.state().phase === "connected");
      clock += CONNECTED_HOLD_MS - 1;
      assert.equal(signIn.state().phase, "connected", "still connected while T3's probe catches up");
      clock += 1;
      // The sign-in ended later (its file gone): the app is told nothing runs, so it offers Connect Claude again.
      fs.rmSync(path.join(configDir, ".credentials.json"));
      assert.equal(signIn.state().phase, "idle");
      assert.equal(signIn.state().failure, null);
      assert.equal(signIn.start().phase, "starting", "a new sign-in starts");
      await until(() => signIn.state().phase === "waiting");
      signIn.submitCode("good-code-123");
      await until(() => signIn.state().phase === "connected");
      assert.ok(fs.existsSync(path.join(configDir, ".credentials.json")));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a wrong code fails with one next step; a cancel or a timeout goes back to a state that starts again", async () => {
    const dir = scratch();
    try {
      const configDir = path.join(dir, "claude-bots");
      const home = path.join(dir, "home");
      fs.mkdirSync(home);
      const signIn = createClaudeSignIn({ configDir, home, claudePath: () => signInStandIn(dir), timeoutMs: 600 });
      signIn.start();
      await until(() => signIn.state().phase === "waiting");
      signIn.submitCode("wrong-code-1");
      await until(() => signIn.state().phase === "failed");
      assert.equal(signIn.state().failure.reason, "code");
      assert.ok(signIn.state().failure.next);
      signIn.start();
      await until(() => signIn.state().phase === "waiting");
      assert.equal(signIn.cancel().phase, "cancelled");
      assert.equal(signIn.state().url, null);
      assert.equal(signIn.start().phase, "starting");
      await until(() => signIn.state().phase === "cancelled", 3000);
      assert.equal(signIn.state().failure.reason, "timeout");
      assert.equal(fs.existsSync(path.join(configDir, ".credentials.json")), false);
      assert.equal(createClaudeSignIn({ configDir, home, claudePath: () => null }).start().failure.reason, "start");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

function request(port, { method = "GET", url, token, body } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const req = http.request(
      { host: "127.0.0.1", port, method, path: url, headers: { Host: `127.0.0.1:${port}`, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(data ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) } : {}) } },
      (res) => {
        let text = "";
        res.on("data", (chunk) => (text += chunk));
        res.on("end", () => resolve({ status: res.statusCode, body: text ? JSON.parse(text) : null }));
      },
    );
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
}

describe("the Connect Claude routes", () => {
  let dir;
  let server;
  let port;
  let token;
  let host;
  before(async () => {
    dir = scratch();
    host = await releaseHost({ slowMs: 100 });
    const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(dir, "state") } });
    fs.mkdirSync(layout.root, { recursive: true });
    const paths = controlPaths(layout, { home: path.join(dir, "home") });
    token = ensureControlToken(paths.controlDir);
    const installer = createClaudeInstaller({ cliDir: paths.cliDir, base: host.base, platform: "linux-x64", signingKey: KEY.key });
    const signIn = createClaudeSignIn({ configDir: paths.claudeBotsDir, home: path.join(dir, "home"), claudePath: () => signInStandIn(dir) });
    server = await startControlServer({ port: 0, paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false, claudeInstaller: installer, claudeSignIn: signIn });
    port = server.address().port;
  });
  after(() => {
    server?.close();
    host?.close();
    useOwnedStateRoot(null);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("are the computer's: every one is admin", () => {
    for (const [route, scope] of Object.entries(PROVIDER_SETUP_ROUTE_SCOPES)) {
      assert.equal(scope, "admin", route);
      assert.equal(ROUTE_SCOPES[route], "admin", route);
    }
  });

  it("refuse a call without the launcher's token", async () => {
    for (const route of Object.keys(PROVIDER_SETUP_ROUTE_SCOPES)) {
      const [method, url] = route.split(" ");
      const answer = await request(port, { method, url, ...(method === "POST" ? { body: {} } : {}) });
      assert.equal(answer.status, 401, route);
      const wrong = await request(port, { method, url, token: "not-the-token", ...(method === "POST" ? { body: {} } : {}) });
      assert.equal(wrong.status, 401, route);
    }
  });

  it("install: progress then ready; sign in: the link, a code, connected", async () => {
    const first = await request(port, { url: "/v1/providers/claude", token });
    assert.equal(first.status, 200);
    assert.equal(first.body.install.phase, "idle");
    const started = await request(port, { method: "POST", url: "/v1/providers/claude/install", token, body: {} });
    assert.equal(started.body.install.phase, "downloading");
    const end = Date.now() + 5000;
    let now = started.body;
    while (now.install.phase !== "ready" && Date.now() < end) now = (await request(port, { url: "/v1/providers/claude", token })).body;
    assert.equal(now.install.phase, "ready");
    assert.equal(now.install.version, "9.9.9");
    assert.equal((await request(port, { method: "POST", url: "/v1/providers/claude/install", token, body: { extra: 1 } })).status, 400);
    await request(port, { method: "POST", url: "/v1/providers/claude/sign-in", token, body: {} });
    let state = null;
    while (Date.now() < end + 5000) {
      state = (await request(port, { url: "/v1/providers/claude", token })).body.signIn;
      if (state.phase === "waiting") break;
    }
    assert.equal(state.url?.startsWith("https://claude.ai/"), true, JSON.stringify(state));
    assert.equal((await request(port, { method: "POST", url: "/v1/providers/claude/sign-in/code", token, body: { code: "x" } })).status, 400);
    assert.equal((await request(port, { method: "POST", url: "/v1/providers/claude/sign-in/code", token, body: { code: "good-code-123" } })).status, 200);
    while (Date.now() < end + 10_000) {
      state = (await request(port, { url: "/v1/providers/claude", token })).body.signIn;
      if (state.phase === "connected") break;
    }
    assert.equal(state.phase, "connected");
    assert.equal((await request(port, { method: "POST", url: "/v1/providers/claude/sign-in/code", token, body: { code: "good-code-123" } })).status, 409);
  });
});
