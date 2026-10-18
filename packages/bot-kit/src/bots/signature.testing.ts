/** Test helpers for signatures (not exported from the package). */
import { ed25519 } from "@noble/curves/ed25519";
import { sha512 } from "@noble/hashes/sha2";

import { base64, utf8 } from "../domain/index.ts";
import { SIGNATURE_NAMESPACE } from "./signature.ts";

/** An SSHSIG made here (an ed25519 key from a seed): for the cases no fixture covers. */
export function makeSshSignature(seed: number, message: Uint8Array, namespace = SIGNATURE_NAMESPACE, keyType = "ssh-ed25519") {
  const privateKey = new Uint8Array(32).fill(seed);
  const publicKey = ed25519.getPublicKey(privateKey);
  const str = (bytes: Uint8Array) => {
    const out = new Uint8Array(4 + bytes.length);
    new DataView(out.buffer).setUint32(0, bytes.length);
    out.set(bytes, 4);
    return out;
  };
  const cat = (...parts: Array<Uint8Array>) => {
    const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let offset = 0;
    for (const part of parts) {
      out.set(part, offset);
      offset += part.length;
    }
    return out;
  };
  const keyBlob = cat(str(utf8(keyType)), str(publicKey));
  const signed = cat(utf8("SSHSIG"), str(utf8(namespace)), str(new Uint8Array()), str(utf8("sha512")), str(sha512(message)));
  const signature = cat(str(utf8("ssh-ed25519")), str(ed25519.sign(signed, privateKey)));
  const version = new Uint8Array([0, 0, 0, 1]);
  const blob = cat(utf8("SSHSIG"), version, str(keyBlob), str(utf8(namespace)), str(new Uint8Array()), str(utf8("sha512")), str(signature));
  const body = base64(blob).match(/.{1,70}/g)!.join("\n");
  return { armored: `-----BEGIN SSH SIGNATURE-----\n${body}\n-----END SSH SIGNATURE-----\n`, publicKey: `${keyType} ${base64(keyBlob)}` };
}

