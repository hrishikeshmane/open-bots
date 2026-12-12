# OpenPGP test vectors

Made with GnuPG 2.0.22 (`gpg --batch --gen-key`, then `gpg --detach-sign`) in a throwaway
`GNUPGHOME` that was deleted afterwards. Only public keys, signatures and the signed file are
here: no private key material. None of these keys signs anything real or is ever trusted for an
install. `test/openpgp-vectors.test.mjs` reads them (no gpg is needed to run it).

| File | What |
| --- | --- |
| `manifest.json` | the signed file (a release manifest's shape) |
| `key-rsa4096.asc` | RSA 4096, sign only: plays the pinned release key (FCB7 E252 ADA8 C401 01EA 19EE 5CA2 7249 BAEC 133A) |
| `key-rsa2048.asc`, `key-rsa3072.asc` | RSA keys of other sizes (74B2…B009, CBA3…E10C) |
| `key-rsa1024.asc` | RSA 1024: too small (C78F…6340) |
| `key-dsa.asc` | DSA 2048: another algorithm (C748…418B) |
| `sig-sha256.asc`, `sig-sha384.asc`, `sig-sha512.asc` | good detached signatures by the RSA 4096 key, armored |
| `sig-sha256-crlf.asc` | `sig-sha256.asc` with CRLF line ends |
| `sig-binary.sig` | a good SHA-256 signature, not armored |
| `sig-sha1.asc`, `sig-sha224.asc` | hashes the verifier does not take |
| `sig-v3.asc` | a version 3 signature (`--force-v3-sigs`) |
| `sig-text.asc` | a text-mode signature (type 0x01, `--textmode`) |
| `sig-other-key.asc`, `sig-rsa3072.asc`, `sig-rsa1024.asc`, `sig-dsa.asc` | signatures by the other keys |
| `sig-two.asc` | two signatures in one block (RSA 4096 and RSA 2048) |
| `clearsigned.asc` | a cleartext signature, not a detached one |
