import { describe, expect, it } from "vite-plus/test";

import {
  ECDSA_FINGERPRINT,
  ECDSA_PUBLIC,
  ECDSA_SIG,
  ED25519_FILE_NAMESPACE_SIG,
  ED25519_FINGERPRINT,
  ED25519_PUBLIC,
  ED25519_SIG,
  OPENSSH_MESSAGE,
} from "./signature.fixtures.ts";
import { makeSshSignature } from "./signature.testing.ts";
import {
  checkSignatures,
  githubHandle,
  githubListsKey,
  githubSigningKeysUrl,
  installSigner,
  parseSshSignature,
  SIGNATURE_NAMESPACE,
  signableShareFile,
  signatureEntry,
  signingPayload,
  withSignature,
} from "./signature.ts";

const entry = (sig: string, extra: Record<string, unknown> = {}) => [{ format: "sshsig", sig, ...extra }];

describe("SSH signatures (OpenSSH-made fixtures)", () => {
  it("verifies ssh-ed25519 and ecdsa-sha2-nistp256 signatures over the canonical spec", () => {
    expect(checkSignatures(entry(ED25519_SIG, { identity: "github:ana" }), OPENSSH_MESSAGE)).toEqual({
      status: "verified",
      keyType: "ssh-ed25519",
      fingerprint: ED25519_FINGERPRINT,
      publicKey: ED25519_PUBLIC,
      github: "ana",
    });
    expect(checkSignatures(entry(ECDSA_SIG), OPENSSH_MESSAGE)).toEqual({ status: "verified", keyType: "ecdsa-sha2-nistp256", fingerprint: ECDSA_FINGERPRINT, publicKey: ECDSA_PUBLIC, github: null });
    // Key order doesn't matter: the canonical form is signed.
    expect(checkSignatures(entry(ED25519_SIG), JSON.parse('{ "hello" : "world" }')).status).toBe("verified");
  });

  it("calls a changed spec, another namespace or a mangled signature bad", () => {
    expect(checkSignatures(entry(ED25519_SIG), { hello: "World" })).toMatchObject({ status: "bad", reason: expect.stringContaining("doesn't match this spec") });
    expect(checkSignatures(entry(ECDSA_SIG), { hello: "world", extra: 1 }).status).toBe("bad");
    expect(checkSignatures(entry(ED25519_FILE_NAMESPACE_SIG), OPENSSH_MESSAGE)).toMatchObject({ status: "bad", reason: expect.stringContaining('made for "file"') });
    expect(checkSignatures(entry(ED25519_SIG.replace("U1NIU0lH", "U1NIU0lI")), OPENSSH_MESSAGE).status).toBe("bad");
    expect(checkSignatures(entry("not a signature"), OPENSSH_MESSAGE).status).toBe("bad");
    expect(checkSignatures(entry(ED25519_SIG.slice(0, 120) + "\n-----END SSH SIGNATURE-----"), OPENSSH_MESSAGE).status).toBe("bad");
    // Repeated fields must agree with the blob.
    expect(checkSignatures(entry(ED25519_SIG, { publicKey: ECDSA_PUBLIC }), OPENSSH_MESSAGE).status).toBe("bad");
    expect(checkSignatures(entry(ED25519_SIG, { namespace: "file" }), OPENSSH_MESSAGE).status).toBe("bad");
    expect(checkSignatures(entry(ED25519_SIG, { publicKey: `${ED25519_PUBLIC} ana@laptop`, namespace: SIGNATURE_NAMESPACE }), OPENSSH_MESSAGE).status).toBe("verified");
    expect(checkSignatures(entry(ED25519_SIG, { trustMe: true }), OPENSSH_MESSAGE).status).toBe("bad");
    expect(checkSignatures([{ format: "pgp", sig: ED25519_SIG }], OPENSSH_MESSAGE).status).toBe("bad");
    expect(checkSignatures([], OPENSSH_MESSAGE).status).toBe("bad");
    expect(checkSignatures(undefined, OPENSSH_MESSAGE)).toEqual({ status: "unsigned" });
  });

  it("takes the first signature that verifies", () => {
    expect(checkSignatures([...entry(ED25519_FILE_NAMESPACE_SIG), ...entry(ECDSA_SIG)], OPENSSH_MESSAGE).status).toBe("verified");
  });

  it("reads the blob's own key and namespace", () => {
    const parsed = parseSshSignature(ED25519_SIG);
    if (typeof parsed === "string") throw new Error(parsed);
    expect(parsed).toMatchObject({ namespace: SIGNATURE_NAMESPACE, hashAlgorithm: "sha512", signatureType: "ssh-ed25519", publicKey: { type: "ssh-ed25519" } });
  });
});

describe("SSH signatures (made here)", () => {
  it("round-trips a signature over a real spec and names the key type it can't check", () => {
    const spec = { id: "x", name: "Tester", nested: { b: 1, a: [true, null] } };
    const made = makeSshSignature(7, signingPayload(spec));
    expect(checkSignatures([signatureEntry(made.armored, "ana-b")], spec)).toMatchObject({ status: "verified", publicKey: made.publicKey, github: "ana-b" });
    // A key type the verifier doesn't know is said plainly (treated as unsigned).
    const rsa = makeSshSignature(7, signingPayload(spec), SIGNATURE_NAMESPACE, "ssh-rsa");
    expect(checkSignatures([signatureEntry(rsa.armored, null)], spec)).toEqual({ status: "unsupported", keyType: "ssh-rsa" });
    // A bad one beats an unsupported one as the reason shown.
    expect(checkSignatures([signatureEntry(rsa.armored, null), signatureEntry(made.armored, null)], { other: 1 }).status).toBe("bad");
  });

  it("reads only real GitHub handles from the claimed identity", () => {
    expect(githubHandle("github:ana")).toBe("ana");
    expect(githubHandle("github:Ana-Lopez-2")).toBe("Ana-Lopez-2");
    for (const bad of ["github:", "github:-ana", "github:ana--b", "github:ana/../x", "github:a".padEnd(48, "a"), "gitlab:ana", 7, undefined]) expect(githubHandle(bad), String(bad)).toBeNull();
    expect(githubSigningKeysUrl("ana")).toBe("https://api.github.com/users/ana/ssh_signing_keys?per_page=100");
  });

  it("matches the key against GitHub's list, comments ignored", () => {
    const answer = [{ id: 1, key: `${ECDSA_PUBLIC}` }, { id: 2, key: `${ED25519_PUBLIC} laptop`, title: "laptop" }];
    expect(githubListsKey(answer, ED25519_PUBLIC)).toBe(true);
    expect(githubListsKey([{ key: ECDSA_PUBLIC }], ED25519_PUBLIC)).toBe(false);
    expect(githubListsKey({ message: "Not Found" }, ED25519_PUBLIC)).toBe(false);
  });

  it("records github:<handle> only once GitHub lists the key", () => {
    const check = checkSignatures(entry(ED25519_SIG, { identity: "github:ana" }), OPENSSH_MESSAGE);
    expect(installSigner(check, "confirmed")).toEqual({ identity: "github:ana", fingerprint: ED25519_FINGERPRINT });
    for (const github of ["not-listed", "unreachable", "checking", null] as const) expect(installSigner(check, github)).toEqual({ identity: `ssh:${ED25519_FINGERPRINT}`, fingerprint: ED25519_FINGERPRINT });
    expect(installSigner({ status: "unsigned" }, "confirmed")).toBeNull();
  });
});

describe("signing a share file", () => {
  const spec = { specVersion: 1, id: "x", name: "X" };
  it("signs only an untouched .openbots.json, over its canonical spec", async () => {
    const { specIntegrity } = await import("../domain/index.ts");
    const file = { openbot: 1, spec, integrity: specIntegrity(spec), exportedAt: "2026-10-18T00:00:00.000Z" };
    const ready = signableShareFile(JSON.stringify(file));
    if (typeof ready === "string") throw new Error(ready);
    expect(ready.payload).toBe('{"id":"x","name":"X","specVersion":1}');
    expect(signableShareFile(JSON.stringify({ ...file, integrity: "sha256-x" }))).toMatch(/doesn't match/);
    expect(signableShareFile(JSON.stringify(spec))).toMatch(/isn't an .openbots.json/);
    const first = makeSshSignature(1, new TextEncoder().encode(ready.payload));
    const once = JSON.parse(withSignature(ready.file, signatureEntry(first.armored, "ana")));
    expect(checkSignatures(once.signatures, once.spec)).toMatchObject({ status: "verified", github: "ana" });
    // Re-signing with the same key replaces its entry; another key adds one.
    const again = JSON.parse(withSignature(once, signatureEntry(first.armored, "ana-2")));
    expect(again.signatures).toHaveLength(1);
    const second = makeSshSignature(2, new TextEncoder().encode(ready.payload));
    expect(JSON.parse(withSignature(again, signatureEntry(second.armored, null))).signatures).toHaveLength(2);
  });
});
