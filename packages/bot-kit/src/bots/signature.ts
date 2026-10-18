/**
 * SSH signatures on share files (research 15 §2.6): who signed a Bot, never what it may do.
 *
 *   ssh-keygen -Y sign -n open-bots.dev/botspec@1 -f ~/.ssh/id_ed25519 <canonical spec>
 *
 * The signed message is the JCS-canonical spec (the bytes whose sha256 is the file's
 * `integrity`); the spec lists every carried file's digest, so one signature covers the files
 * too. The envelope carries `signatures: [{ "format": "sshsig", "identity": "github:<handle>",
 * "sig": "-----BEGIN SSH SIGNATURE-----…" }]`. The armored SSHSIG blob names its own key and
 * namespace (OpenSSH PROTOCOL.sshsig); `namespace` and `publicKey` may be repeated in the entry
 * and must then agree with it. `identity` is only a claim: bot-web checks that the key is in
 * GitHub's public list of the handle's signing keys (`GET /users/<handle>/ssh_signing_keys`,
 * which answers any origin). That proves only that the account lists the key, not who holds it
 * today (a renamed or deleted handle can be re-registered), so the preview says "Key listed on
 * @x's GitHub", never more.
 *
 * Verified here, in pure TypeScript: ssh-ed25519 and ecdsa-sha2-nistp256 (@noble/curves, from
 * T3's catalog). Other key types (RSA, security keys) read as "unsupported": a file is then
 * treated as unsigned and the preview says why. A signed file goes through the same preview,
 * paused routines and zero grants as any other.
 */
import { ed25519 } from "@noble/curves/ed25519";
import { p256 } from "@noble/curves/p256";
import { sha256, sha512 } from "@noble/hashes/sha2";
import * as Predicate from "effect/Predicate";

import { base64, canonicalJson, specIntegrity, utf8 } from "../domain/index.ts";

/** ssh-keygen's `-n`: keeps an OpenBots signature from passing as a git commit's or a file's. */
export const SIGNATURE_NAMESPACE = "open-bots.dev/botspec@1";
export const MAX_SIGNATURES = 4;
const MAX_ARMOR_CHARS = 8_192;
const SUPPORTED_KEYS = ["ssh-ed25519", "ecdsa-sha2-nistp256"] as const;
/** GitHub's username rule: letters, digits and single hyphens, at most 39, no leading hyphen. */
const GITHUB_HANDLE = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
const SIGNATURE_KEYS = new Set(["format", "namespace", "identity", "publicKey", "sig"]);

export interface SshPublicKey {
  /** "ssh-ed25519", "ecdsa-sha2-nistp256", … */
  readonly type: string;
  /** The key's wire blob. */
  readonly blob: Uint8Array;
}

export interface SshSignature {
  readonly publicKey: SshPublicKey;
  readonly namespace: string;
  readonly hashAlgorithm: string;
  readonly signatureType: string;
  readonly signature: Uint8Array;
}

/** What the preview says about a share file's signature. */
export type SignatureCheck =
  | { readonly status: "unsigned" }
  /** A signature is there but proves nothing: treat the file as unsigned. */
  | { readonly status: "bad"; readonly reason: string }
  | { readonly status: "unsupported"; readonly keyType: string }
  | {
      readonly status: "verified";
      readonly keyType: string;
      /** "SHA256:…", as `ssh-keygen -l` prints it. */
      readonly fingerprint: string;
      /** "ssh-ed25519 AAAA…": the line GitHub lists. */
      readonly publicKey: string;
      /** The GitHub handle the file claims, unconfirmed until GitHub lists the key. */
      readonly github: string | null;
    };

/** GitHub's answer about a claimed handle, from bot-web's fetch. */
export type GithubCheck = "checking" | "confirmed" | "not-listed" | "unreachable";

// ---- bytes

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64_INDEX = new Map([...B64].map((char, index) => [char, index]));

/** Strict base64 (padding optional), or null. */
export function fromBase64(text: string): Uint8Array | null {
  const clean = text.replace(/=+$/, "");
  if (clean.length % 4 === 1 || /[^A-Za-z0-9+/]/.test(clean)) return null;
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let bits = 0;
  let value = 0;
  let index = 0;
  for (const char of clean) {
    value = (value << 6) | B64_INDEX.get(char)!;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[index++] = (value >> bits) & 0xff;
    }
  }
  return out;
}

const concat = (...parts: ReadonlyArray<Uint8Array>): Uint8Array => {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
};

/** An SSH `string`: uint32 length, then the bytes. */
const sshString = (bytes: Uint8Array): Uint8Array => {
  const length = new Uint8Array(4);
  new DataView(length.buffer).setUint32(0, bytes.length);
  return concat(length, bytes);
};

const latin1 = (bytes: Uint8Array) => String.fromCharCode(...bytes);

/** Reads SSH wire fields in order; any overrun throws. */
class Reader {
  private offset = 0;
  private readonly bytes: Uint8Array;
  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }
  raw(length: number): Uint8Array {
    if (this.offset + length > this.bytes.length) throw new Error("truncated");
    const out = this.bytes.subarray(this.offset, this.offset + length);
    this.offset += length;
    return out;
  }
  uint32(): number {
    const raw = this.raw(4);
    return new DataView(raw.buffer, raw.byteOffset, 4).getUint32(0);
  }
  string(): Uint8Array {
    return this.raw(this.uint32());
  }
  text(): string {
    return latin1(this.string());
  }
  done(): boolean {
    return this.offset === this.bytes.length;
  }
}

// ---- SSHSIG

/** Parses an armored SSHSIG, or says why it isn't one. */
export function parseSshSignature(armored: string): SshSignature | string {
  if (armored.length > MAX_ARMOR_CHARS) return "the signature is too long";
  const match = /^\s*-----BEGIN SSH SIGNATURE-----\r?\n([A-Za-z0-9+/=\r\n]+)-----END SSH SIGNATURE-----\s*$/.exec(armored);
  if (match === null) return "it isn't an SSH signature (-----BEGIN SSH SIGNATURE-----)";
  const bytes = fromBase64(match[1]!.replace(/\s+/g, ""));
  if (bytes === null) return "its base64 is broken";
  try {
    const reader = new Reader(bytes);
    if (latin1(reader.raw(6)) !== "SSHSIG") return "it isn't an SSHSIG blob";
    if (reader.uint32() !== 1) return "it is a newer SSHSIG version";
    const keyBlob = reader.string();
    const namespace = reader.text();
    reader.string(); // reserved
    const hashAlgorithm = reader.text();
    const signatureBlob = new Reader(reader.string());
    if (!reader.done()) return "it has trailing bytes";
    const signatureType = signatureBlob.text();
    const signature = signatureBlob.string();
    if (!signatureBlob.done()) return "its signature has trailing bytes";
    return { publicKey: { type: new Reader(keyBlob).text(), blob: keyBlob }, namespace, hashAlgorithm, signatureType, signature };
  } catch {
    return "it is cut short";
  }
}

/** "SHA256:…" (unpadded base64 of the key blob's sha256), as ssh-keygen prints it. */
export const sshFingerprint = (key: SshPublicKey): string => `SHA256:${base64(sha256(key.blob)).replace(/=+$/, "")}`;

/** "ssh-ed25519 AAAA…" */
export const sshPublicKeyLine = (key: SshPublicKey): string => `${key.type} ${base64(key.blob)}`;

/** The bytes SSHSIG signs for `message` (PROTOCOL.sshsig §"Signed Data"). */
function signedData(signature: SshSignature, message: Uint8Array): Uint8Array {
  const hash = signature.hashAlgorithm === "sha256" ? sha256(message) : sha512(message);
  return concat(utf8("SSHSIG"), sshString(utf8(signature.namespace)), sshString(new Uint8Array()), sshString(utf8(signature.hashAlgorithm)), sshString(hash));
}

/** An SSH mpint as a non-negative bigint. */
const mpint = (bytes: Uint8Array): bigint => bytes.reduce((value, byte) => (value << 8n) | BigInt(byte), 0n);

/** True when `signature` signs `message` under its own key. Throws for an unsupported key type. */
export function verifySshSignature(signature: SshSignature, message: Uint8Array): boolean {
  if (signature.hashAlgorithm !== "sha512" && signature.hashAlgorithm !== "sha256") return false;
  const data = signedData(signature, message);
  const key = new Reader(signature.publicKey.blob);
  const type = key.text();
  try {
    if (type === "ssh-ed25519") {
      const point = key.string();
      if (!key.done() || point.length !== 32 || signature.signatureType !== "ssh-ed25519" || signature.signature.length !== 64) return false;
      return ed25519.verify(signature.signature, data, point);
    }
    if (type === "ecdsa-sha2-nistp256") {
      if (key.text() !== "nistp256") return false;
      const point = key.string();
      if (!key.done() || signature.signatureType !== "ecdsa-sha2-nistp256") return false;
      const parts = new Reader(signature.signature);
      const r = mpint(parts.string());
      const s = mpint(parts.string());
      if (!parts.done()) return false;
      return p256.verify(new p256.Signature(r, s).toCompactRawBytes(), sha256(data), point, { lowS: false });
    }
  } catch {
    return false;
  }
  throw new Error(`unsupported key type ${type}`);
}

/** The bytes a share file's signature signs: its spec, JCS-canonical. */
export const signingPayload = (rawSpec: unknown): Uint8Array => utf8(canonicalJson(rawSpec));

/** "github:ana" → "ana" (a valid GitHub handle), else null. */
export function githubHandle(identity: unknown): string | null {
  if (typeof identity !== "string" || !identity.startsWith("github:")) return null;
  const handle = identity.slice("github:".length);
  return GITHUB_HANDLE.test(handle) ? handle : null;
}

/**
 * Where GitHub lists a handle's SSH signing keys (public, CORS `*`). GitHub pages the list at 30
 * by default; 100 is its largest page, more keys than any account carries in practice.
 */
export const githubSigningKeysUrl = (handle: string): string => `https://api.github.com/users/${encodeURIComponent(handle)}/ssh_signing_keys?per_page=100`;

/** True when GitHub's answer (`[{ key: "ssh-ed25519 AAAA… [comment]" }, …]`) lists `publicKey`. */
export function githubListsKey(answer: unknown, publicKey: string): boolean {
  if (!Array.isArray(answer)) return false;
  return answer.some((entry) => Predicate.isObject(entry) && typeof entry["key"] === "string" && entry["key"].trim().split(/\s+/).slice(0, 2).join(" ") === publicKey);
}

/**
 * Checks a share file's `signatures` against its spec. Never throws. The first entry that
 * verifies wins; when none does, the most telling reason is kept.
 */
export function checkSignatures(signatures: unknown, rawSpec: unknown): SignatureCheck {
  if (signatures === undefined) return { status: "unsigned" };
  if (!Array.isArray(signatures) || signatures.length === 0) return { status: "bad", reason: '"signatures" must be a non-empty list' };
  if (signatures.length > MAX_SIGNATURES) return { status: "bad", reason: `a file carries at most ${MAX_SIGNATURES} signatures` };
  let message: Uint8Array;
  try {
    message = signingPayload(rawSpec);
  } catch {
    return { status: "bad", reason: "the spec can't be canonicalized" };
  }
  let worst: SignatureCheck | null = null;
  for (const entry of signatures) {
    const check = checkOne(entry, message);
    if (check.status === "verified") return check;
    if (worst === null || (worst.status === "unsupported" && check.status === "bad")) worst = check;
  }
  return worst ?? { status: "unsigned" };
}

function checkOne(entry: unknown, message: Uint8Array): SignatureCheck {
  if (!Predicate.isObject(entry) || Array.isArray(entry)) return { status: "bad", reason: "a signature entry must be an object" };
  const unknown = Object.keys(entry).find((key) => !SIGNATURE_KEYS.has(key));
  if (unknown !== undefined) return { status: "bad", reason: `a signature entry has an unexpected field ("${unknown.slice(0, 40)}")` };
  if (entry["format"] !== "sshsig") return { status: "bad", reason: 'only "sshsig" signatures are read' };
  if (typeof entry["sig"] !== "string") return { status: "bad", reason: 'a signature entry needs its "sig"' };
  const parsed = parseSshSignature(entry["sig"]);
  if (typeof parsed === "string") return { status: "bad", reason: `the signature is unreadable: ${parsed}` };
  if (parsed.namespace !== SIGNATURE_NAMESPACE) {
    return { status: "bad", reason: `it was made for "${parsed.namespace.slice(0, 60)}", not for OpenBots Bots (${SIGNATURE_NAMESPACE})` };
  }
  if (entry["namespace"] !== undefined && entry["namespace"] !== parsed.namespace) return { status: "bad", reason: "the entry's namespace disagrees with its signature" };
  const line = sshPublicKeyLine(parsed.publicKey);
  if (entry["publicKey"] !== undefined && (typeof entry["publicKey"] !== "string" || entry["publicKey"].trim().split(/\s+/).slice(0, 2).join(" ") !== line)) {
    return { status: "bad", reason: "the entry's public key disagrees with its signature" };
  }
  if (!(SUPPORTED_KEYS as ReadonlyArray<string>).includes(parsed.publicKey.type)) return { status: "unsupported", keyType: parsed.publicKey.type.slice(0, 60) };
  if (!verifySshSignature(parsed, message)) return { status: "bad", reason: "it doesn't match this spec: the file changed after it was signed, or it was signed for another" };
  const identity = entry["identity"];
  return { status: "verified", keyType: parsed.publicKey.type, fingerprint: sshFingerprint(parsed.publicKey), publicKey: line, github: githubHandle(identity) };
}

/**
 * Who the install receipt says signed the Bot: `github:<handle>` once GitHub listed the key,
 * else the key itself (`ssh:SHA256:…`). Null for anything not verified.
 */
export function installSigner(check: SignatureCheck, github: GithubCheck | null): { readonly identity: string; readonly fingerprint: string } | null {
  if (check.status !== "verified") return null;
  const identity = check.github !== null && github === "confirmed" ? `github:${check.github}` : `ssh:${check.fingerprint}`;
  return { identity, fingerprint: check.fingerprint };
}

/** The entry `openbots sign` adds to a share file. */
export const signatureEntry = (armored: string, github: string | null): Readonly<Record<string, string>> => ({
  format: "sshsig",
  namespace: SIGNATURE_NAMESPACE,
  ...(github === null ? {} : { identity: `github:${github}` }),
  sig: armored.trim(),
});

/**
 * A share file ready to sign (`openbots sign`): the parsed file and the canonical spec text
 * ssh-keygen signs, or why it can't be signed. Only an .openbots.json whose digest matches its
 * spec: signing a changed file would vouch for the change.
 */
export function signableShareFile(text: string): { readonly file: Readonly<Record<string, unknown>>; readonly payload: string } | string {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return "it isn't JSON";
  }
  if (!Predicate.isObject(json) || Array.isArray(json) || json["openbot"] !== 1 || !Predicate.isObject(json["spec"])) return "it isn't an .openbots.json (export the Bot from OpenBots first)";
  let integrity: string;
  try {
    integrity = specIntegrity(json["spec"]);
  } catch {
    return "its spec can't be canonicalized";
  }
  if (json["integrity"] !== integrity) return "its integrity digest doesn't match its spec (it changed after export)";
  return { file: json, payload: canonicalJson(json["spec"]) };
}

/** The share file with `entry` added to its signatures (one per key: a re-sign replaces it), as pretty JSON. */
export function withSignature(file: Readonly<Record<string, unknown>>, entry: Readonly<Record<string, string>>): string {
  const keyOf = (value: unknown): string | null => {
    if (!Predicate.isObject(value) || typeof value["sig"] !== "string") return null;
    const parsed = parseSshSignature(value["sig"]);
    return typeof parsed === "string" ? null : sshPublicKeyLine(parsed.publicKey);
  };
  const mine = keyOf(entry);
  const others = (Array.isArray(file["signatures"]) ? file["signatures"] : []).filter((other: unknown) => keyOf(other) !== mine);
  const signatures = [...others, entry].slice(-MAX_SIGNATURES);
  return `${JSON.stringify({ ...file, signatures }, null, 2)}\n`;
}
