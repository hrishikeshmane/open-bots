// Claude Code installed by OpenBots itself, for a person who has none ("Connect Claude" in the app,
// and `openbots setup`). It goes into a folder OpenBots owns, `<state>/cli/bin/claude`, never
// `~/.claude`, `~/.local` or a global prefix, and the launcher finds it there the way it finds one
// anywhere else (sandbox.mjs cliInstallDirs: after PATH and the usual install dirs).
//
// The source is the one Claude Code's own installer (claude.ai/install.sh) reads, over https only:
//   <base>/stable                              the version, `1.2.3`
//   <base>/<version>/manifest.json             `platforms[<platform>].checksum` (sha256) and `size`
//   <base>/<version>/manifest.json.sig         an OpenPGP signature over manifest.json's exact bytes
//   <base>/<version>/<platform>/claude         the binary
// What is checked, in order, and nothing runs before all of it passes:
//   1. Every request goes to the publisher's host over https, each redirect checked before it is
//      followed (https, the same host, at most MAX_REDIRECTS), every answer given up after STALL_MS
//      without a byte, and a small answer refused once it passes MAX_TEXT_BYTES as it streams.
//   2. manifest.json is signed by Claude Code's release signing key, pinned below (not fetched): a
//      missing or bad signature, another key, or a manifest naming another version installs nothing.
//      This is the check Claude Code's docs give for its releases ("Binary integrity and code
//      signing"); its install.sh does not make it (it checks the sha256 against the same-host
//      manifest only). The signature covers the manifest, and through it every binary it lists.
//   3. The binary streams into `<state>/cli/tmp/<random>/` (0700, created exclusively), hashed as it
//      arrives, and must have exactly the signed manifest's size and sha256.
//   4. It is run once as `claude --version` (a scratch HOME and config dir, no auto-update) and must
//      say that version, and only then renamed into `<state>/cli/bin/`.
// Not checked: which version `stable` names (that file is unsigned, so a host that lies could
// offer an older signed release; it never replaces a newer one already in `bin/`), and the key's
// revocation (it is pinned until this file changes).
// The binary's own macOS code signature isn't checked here either (the manifest signature is).
// A failure or an interrupted run leaves `bin/` as it was and removes its own temp folder (a
// crash's is swept on the next install), so it can be retried.
// Unlike the vendor's installer it never runs `claude install` (that writes ~/.local and the shell).
import { execFile } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { CLI_INSTALL_DIRS, cliSearchPath, findOnPath } from "./control/sandbox.mjs";
import { downloadFetch, proxyNote } from "./downloadFetch.mjs";

/** Where Claude Code's own installer downloads from. */
export const CLAUDE_RELEASES = "https://downloads.claude.ai/claude-code-releases";
/** The release channel read: the one Claude Code calls stable. */
export const CLAUDE_CHANNEL = "stable";
/** A dev launcher's stand-in release host (QA): honoured only by a dev launcher, and only on loopback. */
export const DEV_RELEASES_ENV = "OPEN_BOTS_DEV_CLAUDE_RELEASES";
/** The stand-in host's signing key (a file holding an armored OpenPGP public key): only for a host on 127.0.0.1. */
export const DEV_RELEASE_KEY_ENV = "OPEN_BOTS_DEV_CLAUDE_RELEASE_KEY";

/**
 * Claude Code's release signing key, pinned. "Anthropic Claude Code Release Signing
 * <security@anthropic.com>", RSA 4096, made 2026-03-30, no expiry, no subkeys. Copied on 2026-12-11
 * from https://downloads.claude.ai/keys/claude-code.asc (that file's sha256: bd70a5e4a268002704024ceba7f8446024114e94f3f0bdd11c23a9e592be81c6).
 * Its fingerprint, CLAUDE_RELEASE_FINGERPRINT, is the one Claude Code's docs publish
 * (https://code.claude.com/docs/en/setup, "Verify the manifest signature") and is checked when
 * this file loads. To update: fetch the key again, compare the fingerprint with the docs, paste.
 */
export const CLAUDE_RELEASE_KEY = `-----BEGIN PGP PUBLIC KEY BLOCK-----

mQINBGnK73ABEACnbytJXkjweYrwIr0aLEFRlH+C0nF44KxFc7gQmJ6PjSPMGZAD
dxZcaixU7zZl8WxEpVO0wLmIH8cf2zGOdyuZg1Yaugk1vHb2b8WBhAGCQJdPgB8W
XquedepEYtk56uP/gCoTjJDUZluEGBHnlnuujSJ4orxEdhSykEoAUfJZGEILPpMd
bphFt/Sn+Eb/TxM5jpKPdwnv8AShNF/1mZU1fWTQq9tRKJUakZj04gdaDFElQXak
CtTij+GT6yoYCARSHwGO+PC/Pr6q4tc+D7LRjxSBvUWDoFSmlqb/PJ1hj9D/7I2O
e4XXniAPWMR56KvxHlzOzrNQdJujbJdSkCwh1ZijkSd3y8ayW5WYUTGdRab99NUw
agzlabe/VVF6kzJ0Scn5q3PihB2Y9Bwo0CKnkYk7a7KT77EWv0Kkq+VHmOtqX3a2
hhX+b6a6ve9rzJ1qZYGj+obv/C3Sx1LzUjAfqVy7RJDf2uAoP5t2g8u/TkSpUxhM
VEjZBkSxYZhMyzQM6t8IgkUfnSrIPTHixbDWARZ4beMOBjxyPZK1nP7OOrNR3TkK
JtwLMQAabURCDnL0PjS0iwBTU4jtumBD1XSULyWuoTvMljrpQr1nV1oDyOt0OLqa
KA2McWtd9PdXhC8y2EIg7TmrTlJLfHYbdmkiCYj4J49Q8HWkN/6WE+RTUwARAQAB
tD5BbnRocm9waWMgQ2xhdWRlIENvZGUgUmVsZWFzZSBTaWduaW5nIDxzZWN1cml0
eUBhbnRocm9waWMuY29tPokCUQQTAQoAOxYhBDHd3iTd+rZ59C170rqpKf8afsrO
BQJpyu9wAhsPBQsJCAcCAiICBhUKCQgLAgQWAgMBAh4HAheAAAoJELqpKf8afsrO
l5IP/2I8X1dFy5xYczWB/coIxGjuzS/V6ByZGZZEJsbr04pmuHiFUykJqPGWGQ6q
U0YF5iEwvEkaagS5m7DzhSEf3FM3Cgafax/6d70tar9Vr1D+w6uPfxetu7u/WYJp
aolIsdh5fTrBh9zSM1Njl8FM8wG8CwZQjS33Oa7d8cwRkgdUWbt6LXgz+cTQNuBn
BgW6Ks7oZFI25dfu0ojDR+aDFJg4+4wZoyDLPvJz1SIrJ5WFGs67zsx9SfS3yZnf
XKmBe+f0dUy+GJ2nFZrXFf99+c0dPEHYO8DCeAHZizjkFrdYtUHdDU0YDYEGkLJa
bE+pgcpkHf5EvsZzHsyDbl95W/eh7pcXMbwkN+W4CBYUE9X4uHhqzWaC5yAVRWUA
1BJ9V4LjZfHPLEJt0I3TxzXiEg9/BVeaTYq9RjaxIFo9Nfk158HqJY6SA5jslBlx
Gv/No8u+xVcze2UJyGVfEIUfm92+0UAIkny3+5cuVV0ICzJxXlXj0CnLM9Lt50wE
p3suVwuBEviCbZ08eAH1Ht8gbBdSsiOkIU8CX3v/scwHHx5q0+NBL6xLrQObg13a
tRXBlKObfElkPN3lTUbUnJOW4U8uSjH8VRP+AujKWMDFe7x0zCs+iYY1mTOvbrTS
9n3CmZUmbynZ+E/QWNENpW/pDNZdWFy43PASmML5FHu4m9Sn
=oqMI
-----END PGP PUBLIC KEY BLOCK-----
`;
export const CLAUDE_RELEASE_FINGERPRINT = "31DDDE24DDFAB679F42D7BD2BAA929FF1A7ECACE";

const VERSION = /^\d+\.\d+\.\d+$/;
const SHA256 = /^[a-f0-9]{64}$/;
const MAX_TEXT_BYTES = 1024 * 1024;
const MAX_BINARY_BYTES = 2 * 1024 * 1024 * 1024;
/** No byte for this long: the download is given up (a slow one keeps going). */
export const STALL_MS = 60_000;
const PROBE_TIMEOUT_MS = 30_000;
/** Redirects followed for one request, each checked as allowedUrl says before it is followed. */
export const MAX_REDIRECTS = 5;
/** A temp folder older than this is a crashed run's, removed by the next install. */
const STALE_TMP_MS = 60 * 60_000;

/** Each failure: one sentence, and the one next step. */
export const INSTALL_FAILURES = Object.freeze({
  network: { message: "Claude Code couldn't be downloaded.", next: "Check this computer's internet connection, then try again." },
  checksum: { message: "The download didn't match its published checksum, so nothing was installed.", next: "Try again. If it keeps happening, something on your network is changing downloads." },
  signature: { message: "The download isn't signed by Claude Code's publisher, so nothing was installed.", next: "Try again later. If it keeps happening, install Claude Code yourself from code.claude.com, and OpenBots picks it up." },
  older: { message: "Claude Code's publisher offered an older version than the one on this computer, so nothing was changed.", next: "Your Claude Code still works. Try again later for the newer one." },
  platform: { message: "Claude Code doesn't run on this kind of computer.", next: "Install Claude Code yourself from code.claude.com, and OpenBots picks it up." },
  probe: { message: "Claude Code downloaded but didn't start on this computer.", next: "Install Claude Code yourself from code.claude.com, and OpenBots picks it up." },
  disk: { message: "Claude Code couldn't be saved on this computer.", next: "Free some disk space, then try again." },
});

export class InstallError extends Error {
  /** `note`: a sentence after the detail (downloadFetch's proxyNote when a proxy carried the bytes). */
  constructor(reason, detail, note = "") {
    super(`${INSTALL_FAILURES[reason].message} (${detail})${note}`);
    this.name = "InstallError";
    this.reason = reason;
    this.word = "CLAUDE_INSTALL_FAILED";
  }
}

// ---- The manifest's signature: OpenPGP (RFC 4880), only what the publisher uses ----------------
// A v4 RSA key and a v4 binary-document signature (type 0x00) with SHA-256/384/512, checked with
// node's crypto. Anything else is refused, never skipped.

const SIGNATURE_HASHES = Object.freeze({ 8: "sha256", 9: "sha384", 10: "sha512" });
const MIN_RSA_BITS = 2048;

/** The bytes inside an ASCII-armored block of `kind` (`SIGNATURE`, `PUBLIC KEY BLOCK`). */
function dearmor(text, kind) {
  const lines = String(text).replace(/\r/g, "").split("\n").map((line) => line.trimEnd());
  const begin = lines.indexOf(`-----BEGIN PGP ${kind}-----`);
  const end = lines.indexOf(`-----END PGP ${kind}-----`, begin + 1);
  if (begin < 0 || end < 0) throw new Error("not an armored OpenPGP block");
  const blank = lines.indexOf("", begin + 1);
  if (blank < 0 || blank > end) throw new Error("an armored block without its blank line");
  const body = lines.slice(blank + 1, end);
  if (/^=[A-Za-z0-9+/]{4}$/.test(body.at(-1) ?? "")) body.pop();
  const base64 = body.join("");
  if (base64 === "" || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw new Error("an armored block that isn't base64");
  return Buffer.from(base64, "base64");
}

/** A reader over `bytes` that throws on any read past the end. */
function reader(bytes) {
  let at = 0;
  const need = (n) => {
    if (at + n > bytes.length) throw new Error("cut short");
  };
  return {
    get at() {
      return at;
    },
    done: () => at === bytes.length,
    u8() {
      need(1);
      return bytes[at++];
    },
    u16() {
      need(2);
      at += 2;
      return bytes.readUInt16BE(at - 2);
    },
    u32() {
      need(4);
      at += 4;
      return bytes.readUInt32BE(at - 4);
    },
    take(n) {
      need(n);
      at += n;
      return bytes.subarray(at - n, at);
    },
    /** A multiprecision integer: its big-endian bytes, leading zeros dropped. */
    mpi() {
      const bits = this.u16();
      const value = this.take(Math.ceil(bits / 8));
      let first = 0;
      while (first < value.length - 1 && value[first] === 0) first++;
      return value.subarray(first);
    },
  };
}

/** The packets of `bytes`: `[{ tag, body }]`. Partial and indeterminate lengths are refused. */
function packets(bytes) {
  const read = reader(bytes);
  const out = [];
  while (!read.done()) {
    const head = read.u8();
    if ((head & 0x80) === 0) throw new Error("not an OpenPGP packet");
    let tag;
    let length;
    if (head & 0x40) {
      tag = head & 0x3f;
      const first = read.u8();
      if (first < 192) length = first;
      else if (first < 224) length = ((first - 192) << 8) + read.u8() + 192;
      else if (first === 255) length = read.u32();
      else throw new Error("a partial-length packet");
    } else {
      tag = (head >> 2) & 0x0f;
      const type = head & 3;
      if (type === 3) throw new Error("an indeterminate-length packet");
      length = type === 0 ? read.u8() : type === 1 ? read.u16() : read.u32();
    }
    out.push({ tag, body: read.take(length) });
  }
  return out;
}

/** Signature subpackets: `[{ type, critical, body }]`. */
function subpackets(bytes) {
  const read = reader(bytes);
  const out = [];
  while (!read.done()) {
    const first = read.u8();
    const length = first < 192 ? first : first < 255 ? ((first - 192) << 8) + read.u8() + 192 : read.u32();
    if (length < 1) throw new Error("an empty subpacket");
    const body = read.take(length);
    out.push({ type: body[0] & 0x7f, critical: (body[0] & 0x80) !== 0, body: body.subarray(1) });
  }
  return out;
}

/**
 * An armored OpenPGP public key as a signing key: its primary key, which must be v4 RSA of at least
 * 2048 bits, and (when `fingerprint` is given) have that fingerprint. `{ key, fingerprint, keyId, bytes }`.
 */
export function readSigningKey(armored, { fingerprint } = {}) {
  const primary = packets(dearmor(armored, "PUBLIC KEY BLOCK")).find((packet) => packet.tag === 6);
  if (primary === undefined) throw new Error("no public key in the block");
  const read = reader(primary.body);
  if (read.u8() !== 4) throw new Error("not a version 4 key");
  read.u32();
  if (read.u8() !== 1) throw new Error("not an RSA key");
  const n = read.mpi();
  const e = read.mpi();
  if (n.length * 8 < MIN_RSA_BITS) throw new Error("an RSA key under 2048 bits");
  const length = Buffer.alloc(3);
  length[0] = 0x99;
  length.writeUInt16BE(primary.body.length, 1);
  const actual = crypto.createHash("sha1").update(length).update(primary.body).digest("hex").toUpperCase();
  if (fingerprint !== undefined && actual !== fingerprint) throw new Error(`the key is ${actual}, not ${fingerprint}`);
  const key = crypto.createPublicKey({ key: { kty: "RSA", n: n.toString("base64url"), e: e.toString("base64url") }, format: "jwk" });
  return { key, fingerprint: actual, keyId: actual.slice(-16), bytes: n.length };
}

/** Claude Code's pinned release key, read once; a wrong paste above fails at load, not at install. */
const CLAUDE_SIGNING_KEY = readSigningKey(CLAUDE_RELEASE_KEY, { fingerprint: CLAUDE_RELEASE_FINGERPRINT });

/**
 * Throws an InstallError("signature") unless `armoredSignature` is a valid signature by
 * `signingKey` (readSigningKey) over exactly `data`.
 */
export function verifyReleaseSignature(data, armoredSignature, signingKey, { now = Date.now() } = {}) {
  const refuse = (detail) => new InstallError("signature", detail);
  let list;
  try {
    list = packets(dearmor(armoredSignature, "SIGNATURE"));
  } catch (error) {
    throw refuse(`unreadable signature: ${error.message}`);
  }
  if (list.length !== 1 || list[0].tag !== 2) throw refuse("not one signature");
  const body = list[0].body;
  let hashedEnd;
  let hashName;
  let value;
  let hashed;
  let unhashed;
  let left16;
  try {
    const read = reader(body);
    if (read.u8() !== 4) throw new Error("not a version 4 signature");
    if (read.u8() !== 0x00) throw new Error("not a signature over a file");
    if (read.u8() !== 1) throw new Error("not an RSA signature");
    hashName = SIGNATURE_HASHES[read.u8()];
    if (hashName === undefined) throw new Error("a hash other than SHA-256, SHA-384 or SHA-512");
    hashed = subpackets(read.take(read.u16()));
    hashedEnd = read.at;
    unhashed = subpackets(read.take(read.u16()));
    left16 = read.take(2);
    value = read.mpi();
    if (!read.done()) throw new Error("bytes after the signature");
  } catch (error) {
    throw refuse(error.message);
  }
  // RFC 9580 5.2.3.11: a signature's creation time MUST be in its hashed area (unhashed data decides nothing).
  const madeAt = hashed.find((sub) => sub.type === 2 && sub.body.length === 4)?.body.readUInt32BE(0) ?? null;
  if (madeAt === null) throw refuse("a signature without its time");
  for (const sub of hashed) {
    if (sub.type === 3 && sub.body.length === 4) {
      const lasts = sub.body.readUInt32BE(0);
      if (lasts !== 0 && (madeAt + lasts) * 1000 < now) throw refuse("the signature has expired");
    } else if (sub.critical && ![2, 16, 33].includes(sub.type)) throw refuse(`a critical subpacket ${sub.type} this can't check`);
  }
  for (const sub of [...hashed, ...unhashed]) {
    if (sub.type === 33 && (sub.body[0] !== 4 || sub.body.subarray(1).toString("hex").toUpperCase() !== signingKey.fingerprint)) throw refuse("signed by another key");
    if (sub.type === 16 && sub.body.toString("hex").toUpperCase() !== signingKey.keyId) throw refuse("signed by another key");
  }
  if (value.length > signingKey.bytes) throw refuse("the signature is longer than the key");
  const trailer = Buffer.alloc(6);
  trailer[0] = 0x04;
  trailer[1] = 0xff;
  trailer.writeUInt32BE(hashedEnd, 2);
  const signed = Buffer.concat([data, body.subarray(0, hashedEnd), trailer]);
  // The digest's first two bytes, as GnuPG checks them; the RSA check below is the one that counts.
  if (!crypto.createHash(hashName).update(signed).digest().subarray(0, 2).equals(left16)) throw refuse("the signature doesn't match the manifest");
  const padded = Buffer.concat([Buffer.alloc(signingKey.bytes - value.length), value]);
  let ok = false;
  try {
    ok = crypto.verify(hashName, signed, { key: signingKey.key, padding: crypto.constants.RSA_PKCS1_PADDING }, padded);
  } catch {
    ok = false;
  }
  if (!ok) throw refuse("the signature doesn't match the manifest");
}

/**
 * The key a release host's manifests must be signed with: Claude Code's pinned key for Claude
 * Code's host; for a stand-in on 127.0.0.1 (a dev launcher's QA host, see releaseBase), the key in
 * the file `$OPEN_BOTS_DEV_CLAUDE_RELEASE_KEY`; for any other host none, so nothing installs.
 */
export function releaseKey({ base = CLAUDE_RELEASES, env = process.env } = {}) {
  if (base === CLAUDE_RELEASES) return CLAUDE_SIGNING_KEY;
  const file = (env[DEV_RELEASE_KEY_ENV] ?? "").trim();
  const url = new URL(base);
  if (!["http:", "https:"].includes(url.protocol) || url.hostname !== "127.0.0.1" || file === "") return null;
  try {
    return readSigningKey(fs.readFileSync(file, "utf8"));
  } catch (error) {
    throw new InstallError("signature", `${DEV_RELEASE_KEY_ENV}: ${error.message}`);
  }
}

/** Claude Code's name for this computer (`linux-x64`, `linux-arm64-musl`, `darwin-arm64`), or null when it ships none. */
export function claudePlatform({ platform = process.platform, arch = process.arch, musl = isMusl(platform) } = {}) {
  const cpu = arch === "x64" ? "x64" : arch === "arm64" ? "arm64" : null;
  if (cpu === null) return null;
  if (platform === "darwin") return `darwin-${cpu}`;
  if (platform === "linux") return `linux-${cpu}${musl ? "-musl" : ""}`;
  return null;
}

function isMusl(platform) {
  return platform === "linux" && ["/lib/libc.musl-x86_64.so.1", "/lib/libc.musl-aarch64.so.1"].some((file) => fs.existsSync(file));
}

/**
 * The release host: Claude Code's own, or on a dev launcher `$OPEN_BOTS_DEV_CLAUDE_RELEASES` when it
 * is an http(s) address on 127.0.0.1 (QA's stand-in host). Anything else is refused.
 */
export function releaseBase({ env = process.env, dev = false } = {}) {
  const wanted = dev ? (env[DEV_RELEASES_ENV] ?? "").trim() : "";
  if (wanted === "") return CLAUDE_RELEASES;
  const url = new URL(wanted);
  if (!["http:", "https:"].includes(url.protocol) || url.hostname !== "127.0.0.1" || url.username !== "" || url.password !== "") throw new Error(`${DEV_RELEASES_ENV}: only an http(s) address on 127.0.0.1`);
  return wanted.replace(/\/+$/, "");
}

/**
 * The only addresses a request or a redirect may go to: base's host over https (Claude Code's
 * release host), or, for the dev stand-in on 127.0.0.1 only, its loopback http under base. Never
 * another host, a userinfo spelling, or a scheme such as file: or data:.
 */
function allowedUrl(raw, base) {
  let url;
  let home;
  try {
    url = new URL(raw);
    home = new URL(base);
  } catch {
    return false;
  }
  if (url.username !== "" || url.password !== "" || url.host !== home.host) return false;
  if (url.protocol === "https:") return true;
  return url.protocol === "http:" && home.protocol === "http:" && home.hostname === "127.0.0.1" && url.href.startsWith(`${home.href.replace(/\/+$/, "")}/`);
}

const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/** A signal that aborts with `signal` or once `ms` pass, and its timer's stop. */
function deadline(signal, ms, what) {
  const controller = new AbortController();
  const onAbort = () => controller.abort(signal.reason);
  if (signal?.aborted) controller.abort(signal.reason);
  signal?.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(new InstallError("network", what)), ms);
  return {
    signal: controller.signal,
    stop: () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    },
  };
}

/** `promise`, or `signal`'s reason once it aborts, whichever is first (a stalled answer may ignore the signal). */
function unlessAborted(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(signal.reason);
  let onAbort;
  const aborted = new Promise((_resolve, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
  });
  return Promise.race([promise, aborted]).finally(() => signal.removeEventListener("abort", onAbort));
}

/** One GET, following at most MAX_REDIRECTS redirects, each checked (allowedUrl) before it is followed. */
async function get(url, { base, fetchImpl = downloadFetch, signal, notFound }) {
  let at = url;
  for (let hops = 0; ; hops += 1) {
    if (!allowedUrl(at, base)) throw new InstallError("network", `refused address ${at}`);
    let response;
    try {
      response = await unlessAborted(fetchImpl(at, { redirect: "manual", signal }), signal);
    } catch (error) {
      if (signal?.aborted) throw signal.reason instanceof InstallError ? signal.reason : new InstallError("network", "stopped");
      throw new InstallError("network", error?.cause?.code ?? error?.message ?? "no answer");
    }
    // A fetch that followed a redirect itself (it was asked not to): its last address is checked too.
    if (response.url && !allowedUrl(response.url, base)) throw new InstallError("network", `refused address ${response.url}`);
    if (REDIRECTS.has(response.status)) {
      await response.body?.cancel().catch(() => {});
      if (hops >= MAX_REDIRECTS) throw new InstallError("network", "too many redirects");
      const location = response.headers.get("location");
      let next = null;
      try {
        next = location === null ? null : new URL(location, at).href;
      } catch {
        // not an address
      }
      if (next === null) throw new InstallError("network", "a redirect without an address");
      at = next;
      continue;
    }
    if (response.status === 404 && notFound) throw notFound();
    if (!response.ok) throw new InstallError("network", `HTTP ${response.status} from ${new URL(at).host}`);
    return response;
  }
}

/**
 * A small answer's exact bytes (a signature is checked over the bytes as fetch hands them over),
 * refused as soon as it passes MAX_TEXT_BYTES and given up after `stallMs` in all.
 */
async function getBytes(url, { stallMs = STALL_MS, signal, ...options }) {
  const timed = deadline(signal, stallMs, "no answer in time");
  try {
    const response = await get(url, { ...options, signal: timed.signal });
    const declared = Number(response.headers.get("content-length") ?? 0);
    if (declared > MAX_TEXT_BYTES) throw new InstallError("network", "answer too large");
    const chunks = [];
    let length = 0;
    const body = response.body?.[Symbol.asyncIterator]?.() ?? (async function* () {})();
    try {
      for (;;) {
        const { value, done } = await unlessAborted(body.next(), timed.signal);
        if (done) break;
        length += value.byteLength;
        if (length > MAX_TEXT_BYTES) throw new InstallError("network", "answer too large");
        chunks.push(value);
      }
    } finally {
      body.return?.().catch(() => {});
    }
    return Buffer.concat(chunks, length);
  } catch (error) {
    if (error instanceof InstallError) throw error;
    if (timed.signal.aborted) throw timed.signal.reason instanceof InstallError ? timed.signal.reason : new InstallError("network", "stopped");
    throw new InstallError("network", error?.code ?? error?.message ?? "the answer broke off");
  } finally {
    timed.stop();
  }
}

const getText = async (url, options) => (await getBytes(url, options)).toString("utf8");

/**
 * The newest release on the channel and its manifest entry for `platform`: `{ version, sha256,
 * size, url }`. The manifest is used only once its signature by `signingKey` (releaseKey) checks out.
 */
export async function resolveRelease({ base = CLAUDE_RELEASES, platform, channel = CLAUDE_CHANNEL, fetchImpl, signal, signingKey, stallMs = STALL_MS } = {}) {
  const version = (await getText(`${base}/${channel}`, { base, fetchImpl, signal, stallMs })).trim();
  if (!VERSION.test(version)) throw new InstallError("network", "the release host didn't name a version", proxyNote(base));
  const key = signingKey === undefined ? releaseKey({ base }) : signingKey;
  if (key === null) throw new InstallError("signature", `no signing key for ${new URL(base).host}`);
  const manifestBytes = await getBytes(`${base}/${version}/manifest.json`, { base, fetchImpl, signal, stallMs });
  const signature = await getText(`${base}/${version}/manifest.json.sig`, { base, fetchImpl, signal, stallMs, notFound: () => new InstallError("signature", `${version} has no manifest signature`) });
  try {
    verifyReleaseSignature(manifestBytes, signature, key);
  } catch (error) {
    if (error instanceof InstallError) error.message += proxyNote(base);
    throw error;
  }
  let manifest;
  try {
    manifest = JSON.parse(manifestBytes.toString("utf8"));
  } catch {
    throw new InstallError("network", "the release's manifest isn't JSON", proxyNote(base));
  }
  // A signed manifest of another release, served under this one's name, is refused (it would be a downgrade).
  if (manifest?.version !== version) throw new InstallError("signature", `the signed manifest is ${String(manifest?.version)}'s, not ${version}'s`);
  const entry = manifest?.platforms?.[platform];
  if (entry === undefined || entry === null) throw new InstallError("platform", `no ${platform} build of ${version}`);
  const sha256 = typeof entry.checksum === "string" ? entry.checksum.toLowerCase() : "";
  if (!SHA256.test(sha256)) throw new InstallError("network", "the manifest has no sha256 for this computer");
  if (!Number.isSafeInteger(entry.size) || entry.size <= 0 || entry.size > MAX_BINARY_BYTES) throw new InstallError("network", "the manifest has no size for this computer");
  return { version, sha256, size: entry.size, url: `${base}/${version}/${platform}/claude` };
}

/** `<cliDir>` and its `bin`/`tmp`, made 0700 when missing; a symlink or another user's folder in their place is refused, and one others can write to is made theirs no longer. */
function ownedDir(dir) {
  try {
    fs.mkdirSync(dir, { mode: 0o700 });
  } catch (error) {
    if (error.code !== "EEXIST") throw new InstallError("disk", error.code ?? error.message);
  }
  const stat = fs.lstatSync(dir);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new InstallError("disk", `${dir} isn't a folder of OpenBots'`);
  if (typeof process.getuid === "function" && stat.uid !== process.getuid()) throw new InstallError("disk", `${dir} belongs to another user`);
  // Another user who could write here could swap the binary after it is checked: ours, so tightened.
  if ((stat.mode & 0o022) !== 0) {
    try {
      fs.chmodSync(dir, stat.mode & 0o755);
    } catch (error) {
      throw new InstallError("disk", error.code ?? error.message);
    }
  }
  return dir;
}

/** When `entry` or anything directly in it last changed (a download being written is a file in its folder). */
function lastChange(entry) {
  const stat = fs.lstatSync(entry);
  let newest = stat.mtimeMs;
  if (stat.isDirectory()) for (const name of fs.readdirSync(entry)) newest = Math.max(newest, fs.lstatSync(path.join(entry, name)).mtimeMs);
  return newest;
}

/** A crashed run's temp folders (nothing in them changed for an hour): removed. A running one keeps writing. */
function sweepStale(tmpDir, now = Date.now()) {
  for (const name of fs.readdirSync(tmpDir)) {
    const entry = path.join(tmpDir, name);
    try {
      if (now - lastChange(entry) > STALE_TMP_MS) fs.rmSync(entry, { recursive: true, force: true });
    } catch {
      // gone already
    }
  }
}

/** `claude --version` in a scratch HOME and config dir, no network update: the version it says, or null. */
export function probeVersion(file, scratch, { timeoutMs = PROBE_TIMEOUT_MS } = {}) {
  const home = path.join(scratch, "home");
  fs.mkdirSync(path.join(home, "config"), { recursive: true, mode: 0o700 });
  // node's own dir too, for a CLI that is a node script (QA's stand-in); the native one ignores it.
  const env = { PATH: ["/usr/bin", "/bin", path.dirname(process.execPath)].join(path.delimiter), HOME: home, CLAUDE_CONFIG_DIR: path.join(home, "config"), DISABLE_AUTOUPDATER: "1", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", LANG: "C.UTF-8" };
  return new Promise((resolve) => {
    execFile(file, ["--version"], { env, cwd: home, timeout: timeoutMs, maxBuffer: 64 * 1024, windowsHide: true }, (error, stdout) => {
      if (error) return resolve(null);
      const match = /^(\d+\.\d+\.\d+)/.exec(String(stdout).trim());
      resolve(match ? match[1] : null);
    });
  });
}

/** `a` is a later version than `b` (both `1.2.3`). */
const newer = (a, b) => {
  const [x, y] = [a, b].map((version) => version.split(".").map(Number));
  for (let index = 0; index < 3; index += 1) if (x[index] !== y[index]) return x[index] > y[index];
  return false;
};

/** The version the Claude Code already in `bin/` says, or null when there is none (or it says none). */
async function installedVersion(file, tmpDir, probe) {
  if (!fs.existsSync(file)) return null;
  let scratch;
  try {
    scratch = fs.mkdtempSync(path.join(tmpDir, "probe-"));
  } catch (error) {
    throw new InstallError("disk", error.code ?? error.message);
  }
  try {
    return await probe(file, scratch);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

/**
 * Download, check, probe and place Claude Code at `<cliDir>/bin/claude`. `onProgress({ phase,
 * receivedBytes, totalBytes, version })`: `downloading` with bytes, then `checking`. Resolves
 * `{ path, version, bytes, ms }`; throws an InstallError (its `reason` a key of INSTALL_FAILURES).
 */
export async function installClaude({ cliDir, base = CLAUDE_RELEASES, platform = claudePlatform(), fetchImpl, onProgress = () => {}, signal, stallMs = STALL_MS, probe = probeVersion, now = Date.now, signingKey } = {}) {
  const started = now();
  if (platform === null) throw new InstallError("platform", `${process.platform}-${process.arch}`);
  ownedDir(cliDir);
  const binDir = ownedDir(path.join(cliDir, "bin"));
  const tmpDir = ownedDir(path.join(cliDir, "tmp"));
  sweepStale(tmpDir);
  const release = await resolveRelease({ base, platform, fetchImpl, signal, stallMs, ...(signingKey === undefined ? {} : { signingKey }) });
  // `stable` is unsigned: a host that names an older (still signed) release never replaces a newer one here.
  const installed = await installedVersion(path.join(binDir, "claude"), tmpDir, probe);
  if (installed !== null && newer(installed, release.version)) throw new InstallError("older", `the host offers ${release.version}, older than the ${installed} installed here`);
  onProgress({ phase: "downloading", receivedBytes: 0, totalBytes: release.size, version: release.version });
  let staging;
  try {
    staging = fs.mkdtempSync(path.join(tmpDir, "claude-"));
  } catch (error) {
    throw new InstallError("disk", error.code ?? error.message);
  }
  try {
    const file = path.join(staging, "claude");
    // The stall timer aborts a download that stops sending; the caller's signal stops it too.
    const stall = new AbortController();
    const onAbort = () => stall.abort(signal.reason);
    signal?.addEventListener("abort", onAbort, { once: true });
    let timer = setTimeout(() => stall.abort(new InstallError("network", "the download stopped")), stallMs);
    const hash = crypto.createHash("sha256");
    let received = 0;
    let handle;
    try {
      const response = await get(release.url, { base, fetchImpl, signal: stall.signal });
      try {
        handle = await fs.promises.open(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW ?? 0), 0o700);
      } catch (error) {
        throw new InstallError("disk", error.code ?? error.message);
      }
      for await (const chunk of response.body) {
        received += chunk.byteLength;
        if (received > release.size) throw new InstallError("checksum", "larger than the manifest says", proxyNote(release.url));
        hash.update(chunk);
        try {
          await handle.write(chunk);
        } catch (error) {
          throw new InstallError("disk", error.code ?? error.message);
        }
        clearTimeout(timer);
        timer = setTimeout(() => stall.abort(new InstallError("network", "the download stopped")), stallMs);
        onProgress({ phase: "downloading", receivedBytes: received, totalBytes: release.size, version: release.version });
      }
    } catch (error) {
      if (error instanceof InstallError) throw error;
      if (stall.signal.aborted) throw stall.signal.reason instanceof InstallError ? stall.signal.reason : new InstallError("network", "stopped");
      throw new InstallError("network", error?.code ?? error?.message ?? "the download broke off");
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      await handle?.close().catch(() => {});
    }
    onProgress({ phase: "checking", receivedBytes: received, totalBytes: release.size, version: release.version });
    // The check comes before anything runs the file.
    if (received !== release.size) throw new InstallError("checksum", `${received} of ${release.size} bytes`, proxyNote(release.url));
    if (hash.digest("hex") !== release.sha256) throw new InstallError("checksum", "sha256 differs", proxyNote(release.url));
    fs.chmodSync(file, 0o755);
    const said = await probe(file, staging);
    if (said !== release.version) throw new InstallError("probe", said === null ? "it didn't say its version" : `it says ${said}, not ${release.version}`);
    const target = path.join(binDir, "claude");
    try {
      fs.renameSync(file, target);
    } catch (error) {
      throw new InstallError("disk", error.code ?? error.message);
    }
    return { path: target, version: release.version, bytes: received, ms: now() - started };
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

/**
 * One install at a time, its state for the app (GET /v1/providers/claude): `{ phase: idle |
 * downloading | checking | ready | failed, receivedBytes, totalBytes, version, failure }`, failure
 * `{ reason, message, next }`. A start while one runs joins it. `onReady(result)` after a success
 * (the launcher looks for the new CLI at once).
 */
export function createClaudeInstaller({ cliDir, base = CLAUDE_RELEASES, fetchImpl, platform = claudePlatform(), onReady = () => {}, log = () => {}, install = installClaude, signingKey }) {
  let state = { phase: "idle", receivedBytes: 0, totalBytes: null, version: null, failure: null };
  let running = null;
  const set = (next) => {
    state = { ...state, ...next };
  };
  return {
    state: () => state,
    /** Starts an install, or joins the one running. Returns the state at once. */
    start() {
      if (running !== null) return state;
      set({ phase: "downloading", receivedBytes: 0, totalBytes: null, version: null, failure: null });
      running = install({ cliDir, base, fetchImpl, platform, onProgress: (progress) => set(progress), ...(signingKey === undefined ? {} : { signingKey }) })
        .then(
          (result) => {
            set({ phase: "ready", failure: null, version: result.version });
            log(`claude code: installed ${result.version} (${result.bytes} bytes in ${Math.round(result.ms / 100) / 10} s)`);
            try {
              onReady(result);
            } catch (error) {
              log(`claude code: ${error?.message ?? error}`);
            }
          },
          (error) => {
            const reason = error instanceof InstallError ? error.reason : "disk";
            set({ phase: "failed", failure: { reason, ...INSTALL_FAILURES[reason] } });
            log(`claude code: not installed: ${error?.message ?? error}`);
          },
        )
        .finally(() => {
          running = null;
        });
      return state;
    },
    /** Resolves once the running install (if any) ends. */
    settled: () => running ?? Promise.resolve(),
  };
}

/**
 * For `openbots setup`: the provider CLI as the launcher finds it, OpenBots' own `<root>/cli/bin`
 * included (after PATH and the usual install dirs), or null.
 */
export function findProviderCliIn(command, { root, pathValue = process.env.PATH ?? "", home = os.homedir(), installDirs = CLI_INSTALL_DIRS } = {}) {
  const dirs = root ? [...installDirs, path.join(path.resolve(root), "cli", "bin")] : installDirs;
  return findOnPath(command, cliSearchPath(pathValue, home, dirs));
}

/** For `openbots setup`: installs Claude Code into `<root>/cli/bin` (installClaude), with progress. */
export function installClaudeCli({ root, onProgress, signal } = {}) {
  return installClaude({ cliDir: path.join(path.resolve(root), "cli"), ...(onProgress ? { onProgress } : {}), ...(signal ? { signal } : {}) });
}
