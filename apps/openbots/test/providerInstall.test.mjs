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

import { createClaudeSignIn, signInLink } from "../src/control/claudeSignIn.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { PROVIDER_SETUP_ROUTE_SCOPES } from "../src/control/providerSetupApi.mjs";
import { APP_SIGN_IN_MARKER, cliInstallDirs, cliSearchPath, findOnPath, ownerLoginStore, ownedCliBin, useOwnedStateRoot } from "../src/control/sandbox.mjs";
import { ROUTE_SCOPES } from "../src/control/scopes.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { ensureControlToken } from "../src/control/token.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { CLAUDE_RELEASE_FINGERPRINT, CLAUDE_RELEASES, claudePlatform, createClaudeInstaller, DEV_RELEASE_KEY_ENV, findProviderCliIn, installClaude as realInstallClaude, InstallError, readSigningKey, releaseBase, releaseKey, verifyReleaseSignature } from "../src/providerInstall.mjs";

const scratch = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-connect-")));
const binary = (version) => Buffer.from(`#!/bin/sh\nif [ "$1" = "--version" ]; then echo "${version} (Claude Code)"; exit 0; fi\nexit 3\n`);
const sha = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

// OpenPGP as Claude Code's release host writes it (RFC 4880): a v4 RSA key, a v4 binary signature.
const u16 = (n) => Buffer.from([n >> 8, n & 0xff]);
const u32 = (n) => {
  const out = Buffer.alloc(4);
  out.writeUInt32BE(n);
  return out;
};
const pgpPacket = (tag, body) => Buffer.concat([Buffer.from([0xc0 | tag, 255]), u32(body.length), body]);
const mpi = (raw) => {
  let first = 0;
  while (first < raw.length - 1 && raw[first] === 0) first++;
  const value = raw.subarray(first);
  return Buffer.concat([u16((value.length - 1) * 8 + (32 - Math.clz32(value[0]))), value]);
};
const armor = (kind, bytes) => `-----BEGIN PGP ${kind}-----\n\n${bytes.toString("base64").match(/.{1,64}/g).join("\n")}\n-----END PGP ${kind}-----\n`;
const sub = (type, body) => Buffer.concat([Buffer.from([body.length + 1, type]), body]);

/** A signing key of the test's own: `{ armored, fingerprint, key (readSigningKey), sign(data) }`. */
function testSigningKey() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = publicKey.export({ format: "jwk" });
  const body = Buffer.concat([Buffer.from([4]), u32(Math.floor(Date.now() / 1000)), Buffer.from([1]), mpi(Buffer.from(jwk.n, "base64url")), mpi(Buffer.from(jwk.e, "base64url"))]);
  const fingerprint = crypto.createHash("sha1").update(Buffer.from([0x99])).update(u16(body.length)).update(body).digest("hex").toUpperCase();
  const armored = armor("PUBLIC KEY BLOCK", pgpPacket(6, body));
  const sign = (data) => {
    const hashed = Buffer.concat([sub(2, u32(Math.floor(Date.now() / 1000))), sub(33, Buffer.concat([Buffer.from([4]), Buffer.from(fingerprint, "hex")]))]);
    const head = Buffer.concat([Buffer.from([4, 0x00, 1, 10]), u16(hashed.length), hashed]);
    const signed = Buffer.concat([data, head, Buffer.from([4, 0xff]), u32(head.length)]);
    const unhashed = sub(16, Buffer.from(fingerprint.slice(-16), "hex"));
    const digest = crypto.createHash("sha512").update(signed).digest();
    return armor("SIGNATURE", pgpPacket(2, Buffer.concat([head, u16(unhashed.length), unhashed, digest.subarray(0, 2), mpi(crypto.sign("sha512", signed, privateKey))])));
  };
  return { armored, fingerprint, key: readSigningKey(armored), sign };
}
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
