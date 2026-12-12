// The release-manifest signature check (providerInstall.mjs verifyReleaseSignature, readSigningKey)
// against signatures an independent implementation made: GnuPG 2.0.22, in a throwaway home, over
// fixtures/openpgp/manifest.json (fixtures/openpgp/README.md lists every file). The RSA 4096 key
// there plays Claude Code's pinned key. Each vector is accepted or refused as the verifier claims:
// only a v4 RSA signature over the file (type 0x00), SHA-256/384/512, by that key, one signature,
// armored. Byte-level variants of GnuPG's good signature are made here from it; the ECC signatures
// (GnuPG 2.0 has no ECC) and the ones that need a different hashed area are made with node's
// crypto. No gpg runs at test time.
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";

import { CLAUDE_RELEASE_FINGERPRINT, CLAUDE_RELEASE_KEY, InstallError, readSigningKey, releaseKey, verifyReleaseSignature } from "../src/providerInstall.mjs";

const fixture = (name) => fs.readFileSync(path.join(import.meta.dirname, "fixtures", "openpgp", name));
const MANIFEST = fixture("manifest.json");
const key = (name, fingerprint) => readSigningKey(fixture(`key-${name}.asc`).toString("utf8"), fingerprint ? { fingerprint } : {});
const PINNED = key("rsa4096", "FCB7E252ADA8C40101EA19EE5CA27249BAEC133A");
const RSA2048 = key("rsa2048", "74B218F786597A63CB31232AB1C6D2995722B009");
const RSA3072 = key("rsa3072", "CBA3B07B9AE796B6A415402D89CE50315B82E10C");

const refusedAs = (pattern) => (error) => error instanceof InstallError && error.reason === "signature" && pattern.test(error.message);
const accepts = (signature, { data = MANIFEST, by = PINNED } = {}) => assert.doesNotThrow(() => verifyReleaseSignature(data, signature, by));
const refuses = (signature, pattern, { data = MANIFEST, by = PINNED } = {}) => assert.throws(() => verifyReleaseSignature(data, signature, by), refusedAs(pattern));

// ---- packet surgery on GnuPG's signature -----------------------------------------------------
const u16 = (n) => Buffer.from([(n >> 8) & 0xff, n & 0xff]);
const u32 = (n) => {
  const out = Buffer.alloc(4);
  out.writeUInt32BE(n);
  return out;
};
/** The bytes of an armored block (the CRC line dropped). */
function unarmor(text) {
  const lines = String(text).replace(/\r/g, "").split("\n");
  const begin = lines.findIndex((line) => line.startsWith("-----BEGIN PGP"));
  const end = lines.findIndex((line, index) => index > begin && line.startsWith("-----END PGP"));
  const blank = lines.indexOf("", begin);
  return Buffer.from(lines.slice(blank + 1, end).filter((line) => !line.startsWith("=")).join(""), "base64");
}
const armor = (bytes, { kind = "SIGNATURE", crc = true } = {}) => {
  const lines = bytes.toString("base64").match(/.{1,64}/g).join("\n");
  return `-----BEGIN PGP ${kind}-----\n\n${lines}\n${crc ? `=${crc24(bytes)}\n` : ""}-----END PGP ${kind}-----\n`;
};
function crc24(bytes) {
  let crc = 0xb704ce;
  for (const byte of bytes) {
    crc ^= byte << 16;
    for (let bit = 0; bit < 8; bit += 1) {
      crc <<= 1;
      if (crc & 0x1000000) crc ^= 0x1864cfb;
    }
  }
  return Buffer.from([(crc >> 16) & 0xff, (crc >> 8) & 0xff, crc & 0xff]).toString("base64");
}
/** The first packet's body (old or new format, definite length). */
function firstBody(bytes) {
  const head = bytes[0];
  if (head & 0x40) {
    const first = bytes[1];
    if (first < 192) return bytes.subarray(2, 2 + first);
    if (first < 224) return bytes.subarray(3, 3 + ((first - 192) << 8) + bytes[2] + 192);
    return bytes.subarray(6, 6 + bytes.readUInt32BE(2));
  }
  const type = head & 3;
  if (type === 0) return bytes.subarray(2, 2 + bytes[1]);
  if (type === 1) return bytes.subarray(3, 3 + bytes.readUInt16BE(1));
  return bytes.subarray(5, 5 + bytes.readUInt32BE(1));
}
/** A new-format packet. */
const packet = (tag, body) => Buffer.concat([Buffer.from([0xc0 | tag, 255]), u32(body.length), body]);
/** A v4 signature body's parts. */
function parts(body) {
  const hashedLength = body.readUInt16BE(4);
  const hashedEnd = 6 + hashedLength;
  const unhashedLength = body.readUInt16BE(hashedEnd);
  const unhashedEnd = hashedEnd + 2 + unhashedLength;
  return { head: body.subarray(0, 4), hashed: body.subarray(6, hashedEnd), unhashed: body.subarray(hashedEnd + 2, unhashedEnd), left16: body.subarray(unhashedEnd, unhashedEnd + 2), mpi: body.subarray(unhashedEnd + 2) };
}
const join = ({ head, hashed, unhashed, left16, mpi }) => Buffer.concat([head, u16(hashed.length), hashed, u16(unhashed.length), unhashed, left16, mpi]);
const sub = (type, body) => Buffer.concat([Buffer.from([body.length + 1, type]), body]);

const GOOD = fixture("sig-sha256.asc").toString("utf8");
const GOOD_BYTES = unarmor(GOOD);
const GOOD_BODY = firstBody(GOOD_BYTES);
/** GnuPG's good signature with its body changed by `change(parts)`, as one new-format packet. */
const altered = (change) => armor(packet(2, join(change({ ...parts(GOOD_BODY) }))));
const flip = (bytes, at) => {
  const copy = Buffer.from(bytes);
  copy[at < 0 ? copy.length + at : at] ^= 0x01;
  return copy;
};

describe("signatures GnuPG made", () => {
  it("reads GnuPG's public keys and recomputes their fingerprints; a key under 2048 bits or not RSA is refused", () => {
    assert.equal(PINNED.fingerprint, "FCB7E252ADA8C40101EA19EE5CA27249BAEC133A");
    assert.equal(PINNED.bytes, 512);
    assert.equal(RSA3072.bytes, 384);
    assert.throws(() => key("rsa4096", "74B218F786597A63CB31232AB1C6D2995722B009"), /the key is FCB7E252/);
    assert.throws(() => key("rsa1024"), /under 2048 bits/);
    assert.throws(() => key("dsa"), /not an RSA key/);
  });

  it("a good detached signature, armored, with SHA-256, SHA-384 or SHA-512, is accepted (CRLF armor too)", () => {
    for (const name of ["sig-sha256.asc", "sig-sha384.asc", "sig-sha512.asc", "sig-sha256-crlf.asc"]) accepts(fixture(name).toString("utf8"));
  });

  it("a good signature by a key of another size checks against that key, and only that key", () => {
    accepts(fixture("sig-rsa3072.asc").toString("utf8"), { by: RSA3072 });
    accepts(fixture("sig-other-key.asc").toString("utf8"), { by: RSA2048 });
    refuses(fixture("sig-rsa3072.asc").toString("utf8"), /another key/);
    refuses(fixture("sig-sha256.asc").toString("utf8"), /another key/, { by: RSA3072 });
  });

  it("refuses what the verifier doesn't take: SHA-1, SHA-224, v3, text mode, cleartext, not armored", () => {
    refuses(fixture("sig-sha1.asc").toString("utf8"), /a hash other than/);
    refuses(fixture("sig-sha224.asc").toString("utf8"), /a hash other than/);
    refuses(fixture("sig-v3.asc").toString("utf8"), /not a version 4 signature/);
    refuses(fixture("sig-text.asc").toString("utf8"), /not a signature over a file/);
    refuses(fixture("clearsigned.asc").toString("utf8"), /not a signature over a file|not an armored/);
    refuses(fixture("sig-binary.sig").toString("latin1"), /not an armored OpenPGP block/);
  });

  it("refuses a signature by another key, by DSA, by a 1024-bit key, and two signatures in one", () => {
    refuses(fixture("sig-other-key.asc").toString("utf8"), /another key/);
    refuses(fixture("sig-dsa.asc").toString("utf8"), /not an RSA signature/);
    refuses(fixture("sig-rsa1024.asc").toString("utf8"), /another key/);
    refuses(fixture("sig-two.asc").toString("utf8"), /not one signature/);
  });

  it("refuses the file one byte changed, and the signature one byte changed", () => {
    refuses(GOOD, /doesn't match/, { data: flip(MANIFEST, 12) });
    refuses(GOOD, /doesn't match/, { data: Buffer.concat([MANIFEST, Buffer.from("\n")]) });
    refuses(armor(flip(GOOD_BYTES, -1)), /doesn't match/);
    refuses(armor(flip(GOOD_BYTES, -200)), /doesn't match/);
  });

  it("refuses a cut-off packet, one with bytes after the signature, and packets appended", () => {
    refuses(armor(GOOD_BYTES.subarray(0, GOOD_BYTES.length - 1)), /cut short/);
    refuses(armor(packet(2, GOOD_BODY.subarray(0, GOOD_BODY.length - 3))), /cut short/);
    refuses(armor(packet(2, Buffer.concat([GOOD_BODY, Buffer.from([0])]))), /bytes after the signature/);
    refuses(armor(Buffer.concat([GOOD_BYTES, Buffer.from([0xca, 0x03, 0x50, 0x47, 0x50])])), /not one signature/);
    refuses(armor(Buffer.concat([GOOD_BYTES, GOOD_BYTES])), /not one signature/);
    refuses(armor(Buffer.concat([GOOD_BYTES, Buffer.from([0x00])])), /not an OpenPGP packet/);
  });

  it("takes either packet length format, and refuses partial and indeterminate lengths", () => {
    assert.equal(GOOD_BYTES[0] & 0x40, 0, "GnuPG wrote an old-format packet");
    accepts(armor(packet(2, GOOD_BODY)));
    const twoOctet = Buffer.concat([Buffer.from([0xc2, ((GOOD_BODY.length - 192) >> 8) + 192, (GOOD_BODY.length - 192) & 0xff]), GOOD_BODY]);
    accepts(armor(twoOctet));
    refuses(armor(Buffer.concat([Buffer.from([0xc2, 0xe0 + 9]), GOOD_BODY.subarray(0, 512), Buffer.from([GOOD_BODY.length - 512]), GOOD_BODY.subarray(512)])), /partial-length/);
    refuses(armor(Buffer.concat([Buffer.from([0x8b]), GOOD_BODY])), /indeterminate-length/);
  });

  it("everything hashed is bound: its time, its hash, its type; the digest's first two bytes must agree", () => {
    const { hashed } = parts(GOOD_BODY);
    const creation = hashed.indexOf(Buffer.from([5, 2]));
    assert.ok(creation >= 0, "GnuPG's hashed area has its creation time");
    refuses(altered((p) => ({ ...p, hashed: flip(p.hashed, creation + 5) })), /doesn't match/);
    refuses(altered((p) => ({ ...p, head: Buffer.from([4, 0, 1, 10]) })), /doesn't match/);
    refuses(altered((p) => ({ ...p, head: Buffer.from([4, 1, 1, 8]) })), /not a signature over a file/);
    refuses(altered((p) => ({ ...p, left16: flip(p.left16, 0) })), /doesn't match/);
  });

  it("unhashed data decides nothing: an added note is ignored, an issuer naming another key is refused", () => {
    accepts(altered((p) => ({ ...p, unhashed: Buffer.concat([p.unhashed, sub(20, Buffer.concat([Buffer.from([0x80, 0, 0, 0]), u16(1), u16(1), Buffer.from("ab")]))]) })));
    // The pinned key's signature with its (unhashed) issuer naming another key.
    refuses(altered((p) => ({ ...p, unhashed: sub(16, Buffer.from(RSA2048.keyId, "hex")) })), /another key/);
    // Another key's signature with its issuer lying that the pinned key made it.
    const other = firstBody(unarmor(fixture("sig-other-key.asc").toString("utf8")));
    const lying = parts(other);
    refuses(armor(packet(2, join({ ...lying, unhashed: sub(16, Buffer.from(PINNED.keyId, "hex")) }))), /doesn't match|longer than the key/);
    // With no issuer at all, the pinned key's good signature still checks (the key is pinned, not looked up).
    accepts(altered((p) => ({ ...p, unhashed: Buffer.alloc(0) })));
  });

  it("an armor's CRC is not trusted either way (RFC 9580 6.1); its blank line and base64 are required", () => {
    accepts(armor(GOOD_BYTES, { crc: false }));
    accepts(GOOD.replace(/\n=[A-Za-z0-9+/]{4}\n/, "\n=AAAA\n"));
    accepts(`some text before\n${GOOD}and after\n`);
    refuses(GOOD.replace("\n\n", "\n"), /without its blank line/);
    refuses(GOOD.replace("\n\n", "\n\n!"), /isn't base64/);
  });
});

// ---- signatures GnuPG 2.0 can't make --------------------------------------------------------
const mpi = (raw) => {
  let first = 0;
  while (first < raw.length - 1 && raw[first] === 0) first++;
  const value = raw.subarray(first);
  return Buffer.concat([u16((value.length - 1) * 8 + (32 - Math.clz32(value[0]))), value]);
};
/** A v4 signature packet by algorithm `pk` over MANIFEST, signed by `sign(signedBytes)` → MPIs. */
function signature({ pk, hash = 8, hashName = "sha256", hashed, unhashed = Buffer.alloc(0), sign }) {
  const head = Buffer.concat([Buffer.from([4, 0x00, pk, hash]), u16(hashed.length), hashed]);
  const signed = Buffer.concat([MANIFEST, head, Buffer.from([4, 0xff]), u32(head.length)]);
  const digest = crypto.createHash(hashName).update(signed).digest();
  return armor(packet(2, Buffer.concat([head, u16(unhashed.length), unhashed, digest.subarray(0, 2), sign(signed, digest)])));
}
const now = Math.floor(Date.now() / 1000);

describe("signatures made here", () => {
  it("refuses an EdDSA (Ed25519) and an ECDSA (P-256) signature, and their keys", () => {
    const ed = crypto.generateKeyPairSync("ed25519");
    const edRaw = Buffer.from(ed.publicKey.export({ format: "jwk" }).x, "base64url");
    const edKey = Buffer.concat([Buffer.from([4]), u32(now), Buffer.from([22, 9, 0x2b, 0x06, 0x01, 0x04, 0x01, 0xda, 0x47, 0x0f, 0x01]), mpi(Buffer.concat([Buffer.from([0x40]), edRaw]))]);
    assert.throws(() => readSigningKey(armor(packet(6, edKey), { kind: "PUBLIC KEY BLOCK" })), /not an RSA key/);
    const edSig = signature({ pk: 22, hashed: sub(2, u32(now)), sign: (_signed, digest) => {
      const rs = crypto.sign(null, digest, ed.privateKey);
      return Buffer.concat([mpi(rs.subarray(0, 32)), mpi(rs.subarray(32))]);
    } });
    refuses(edSig, /not an RSA signature/);

    const ec = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
    const ecSig = signature({ pk: 19, hashed: sub(2, u32(now)), sign: (signed) => {
      const rs = crypto.sign("sha256", signed, { key: ec.privateKey, dsaEncoding: "ieee-p1363" });
      return Buffer.concat([mpi(rs.subarray(0, 32)), mpi(rs.subarray(32))]);
    } });
    refuses(ecSig, /not an RSA signature/);
  });

  describe("by an RSA key of the test's own", () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
    const jwk = publicKey.export({ format: "jwk" });
    const body = Buffer.concat([Buffer.from([4]), u32(now), Buffer.from([1]), mpi(Buffer.from(jwk.n, "base64url")), mpi(Buffer.from(jwk.e, "base64url"))]);
    const own = readSigningKey(armor(packet(6, body), { kind: "PUBLIC KEY BLOCK" }));
    const rsa = (hashed, options = {}) => signature({ pk: 1, hashed, ...options, sign: (signed) => mpi(crypto.sign(options.hashName ?? "sha256", signed, privateKey)) });

    it("its good signature checks, and one with no time in its hashed area is refused (RFC 9580 5.2.3.11)", () => {
      accepts(rsa(sub(2, u32(now))), { by: own });
      refuses(rsa(Buffer.alloc(0)), /without its time/, { by: own });
      // A time only in the unhashed area decides nothing.
      refuses(rsa(Buffer.alloc(0), { unhashed: sub(2, u32(now)) }), /without its time/, { by: own });
    });

    it("refuses an expired signature, and a critical hashed subpacket it can't check", () => {
      refuses(rsa(Buffer.concat([sub(2, u32(now - 100)), sub(3, u32(10))])), /expired/, { by: own });
      accepts(rsa(Buffer.concat([sub(2, u32(now)), sub(3, u32(0))])), { by: own });
      refuses(rsa(Buffer.concat([sub(2, u32(now)), Buffer.from([2, 0x80 | 27, 0x03])])), /critical subpacket 27/, { by: own });
    });

    it("a hashed issuer fingerprint must name the key; a hash name outside 256/384/512 is refused", () => {
      const fingerprint = Buffer.from(own.fingerprint, "hex");
      accepts(rsa(Buffer.concat([sub(2, u32(now)), sub(33, Buffer.concat([Buffer.from([4]), fingerprint]))])), { by: own });
      refuses(rsa(Buffer.concat([sub(2, u32(now)), sub(33, Buffer.concat([Buffer.from([4]), Buffer.from(PINNED.fingerprint, "hex")]))])), /another key/, { by: own });
      refuses(rsa(sub(2, u32(now)), { hash: 11, hashName: "sha224" }), /a hash other than/, { by: own });
      accepts(rsa(sub(2, u32(now)), { hash: 10, hashName: "sha512" }), { by: own });
    });

    it("refuses a signature value longer than the key, and an MPI that runs past the packet", () => {
      const tooLong = signature({ pk: 1, hashed: sub(2, u32(now)), sign: () => mpi(Buffer.alloc(257, 0xff)) });
      refuses(tooLong, /longer than the key/, { by: own });
      const pastEnd = signature({ pk: 1, hashed: sub(2, u32(now)), sign: () => Buffer.concat([u16(2048), Buffer.alloc(10, 1)]) });
      refuses(pastEnd, /cut short/, { by: own });
    });
  });
});

describe("the pinned key", () => {
  it("is Claude Code's, read and its fingerprint recomputed when the installer loads", () => {
    assert.equal(releaseKey().fingerprint, CLAUDE_RELEASE_FINGERPRINT);
    assert.equal(releaseKey().bytes * 8, 4096);
  });

  it("a changed constant fails loudly: one changed letter of the key is another key, or no key", () => {
    const lines = CLAUDE_RELEASE_KEY.split("\n");
    const at = lines.findIndex((line) => line.startsWith("agzlabe"));
    lines[at] = `b${lines[at].slice(1)}`;
    assert.throws(() => readSigningKey(lines.join("\n"), { fingerprint: CLAUDE_RELEASE_FINGERPRINT }), /not 31DDDE24|cut short|not a version 4 key|not an RSA key/);
  });
});
