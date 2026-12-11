// A release signing key of a test's own, and OpenPGP signatures by it, as Claude Code's release
// host writes them (RFC 4880: a v4 RSA key, a v4 binary-document signature). For the installer's
// tests and for QA's stand-in release host (scripts/qa/connect-claude-e2e.ts); never a real key.
import * as crypto from "node:crypto";

import { readSigningKey } from "../src/providerInstall.mjs";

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
export function testSigningKey() {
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
