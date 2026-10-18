/**
 * Signatures made by OpenSSH 10 (`ssh-keygen -Y sign`, in Alpine 3.24) over the canonical JSON
 * {"hello":"world"}, so the verifier is checked against the real tool, not only against itself.
 * Public halves only: the private keys were thrown away.
 */
export const OPENSSH_MESSAGE = { hello: "world" };
export const ED25519_PUBLIC = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAICbRuQMajIH8nim6WupRcehbxG6sZ5JLtkZoScWqpAdA";
export const ED25519_FINGERPRINT = "SHA256:ZPyXH9Uij16ckg4/uk2uAXJC4uY7Jv3SP1heeL0ojjE";
export const ECDSA_PUBLIC = "ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYAAAAIbmlzdHAyNTYAAABBBFwCvrXdAD7VByhv8Awlf3Sij4aayibkOQmU+MVkSbpYGSLFjpMOBZQtwuQlsMZB1m6m77826V85NnHG336NZec=";
export const ECDSA_FINGERPRINT = "SHA256:wHMt1zywObj4SNxhYtG1H+5xRqsANT53yyfvNmBRe5g";
export const ED25519_SIG = `-----BEGIN SSH SIGNATURE-----
U1NIU0lHAAAAAQAAADMAAAALc3NoLWVkMjU1MTkAAAAgJtG5AxqMgfyeKbpa6lFx6FvEbq
xnkku2RmhJxaqkB0AAAAAXb3Blbi1ib3RzLmRldi9ib3RzcGVjQDEAAAAAAAAABnNoYTUx
MgAAAFMAAAALc3NoLWVkMjU1MTkAAABAHbAIeX3aRNh7BB3AJN5C5G1hASz0EbrSUtynsP
2ufXMpwpE6u8GGT1fzBLAp83/Qgc8dEmaedS97GPc2acKvDw==
-----END SSH SIGNATURE-----`;
export const ECDSA_SIG = `-----BEGIN SSH SIGNATURE-----
U1NIU0lHAAAAAQAAAGgAAAATZWNkc2Etc2hhMi1uaXN0cDI1NgAAAAhuaXN0cDI1NgAAAE
EEXAK+td0APtUHKG/wDCV/dKKPhprKJuQ5CZT4xWRJulgZIsWOkw4FlC3C5CWwxkHWbqbv
vzbpXzk2ccbffo1l5wAAABdvcGVuLWJvdHMuZGV2L2JvdHNwZWNAMQAAAAAAAAAGc2hhNT
EyAAAAZQAAABNlY2RzYS1zaGEyLW5pc3RwMjU2AAAASgAAACEAwJffuz3EhxfChOparZ84
EoghwEcQeFCyHXtiW3O7qZ0AAAAhANQIPpKrG2N+qvUPBxdy0+zLoQEemgtSQazEgY/3em
H0
-----END SSH SIGNATURE-----`;
/** The same key, `-n file`: a signature for another purpose. */
export const ED25519_FILE_NAMESPACE_SIG = `-----BEGIN SSH SIGNATURE-----
U1NIU0lHAAAAAQAAADMAAAALc3NoLWVkMjU1MTkAAAAgJtG5AxqMgfyeKbpa6lFx6FvEbq
xnkku2RmhJxaqkB0AAAAAEZmlsZQAAAAAAAAAGc2hhNTEyAAAAUwAAAAtzc2gtZWQyNTUx
OQAAAEA5PgR9ghqgTxtXpmwMIrwYpxO+wpl2ykd1kpX5KpX/cPwTzjkRZtaKCA+PW6G/D+
3w+7Kwp8taz3Dm+wYSo/gG
-----END SSH SIGNATURE-----`;
