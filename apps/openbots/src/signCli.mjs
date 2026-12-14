// `openbots sign <file.openbots.json> [--key ~/.ssh/id_ed25519] [--github <handle>] [--out <file>]`:
// adds an SSH signature to a share file (research 15 §2.6; bot-kit bots/signature.ts). The system's
// `ssh-keygen -Y sign` (OpenSSH 8.0 or newer) signs the file's canonical spec under the namespace
// open-bots.dev/botspec@1, so it can't pass as a git or file signature; a key with a passphrase
// asks for it, and a .pub path signs through ssh-agent. `--github` names the account whose public
// signing keys list this key: the import preview checks it there and says "Signed by @<handle>".
// Nothing leaves this machine; the file is rewritten (or written to --out) only once the new
// signature verifies.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { importKit } from "./kit.mjs";

const DEFAULT_KEYS = ["id_ed25519", "id_ecdsa"];

/** The key to sign with: --key, else ~/.ssh/id_ed25519, else ~/.ssh/id_ecdsa. */
export function signingKey(option, home = os.homedir()) {
  if (option) return path.resolve(option.replace(/^~(?=\/|$)/, home));
  return DEFAULT_KEYS.map((name) => path.join(home, ".ssh", name)).find((file) => fs.existsSync(file)) ?? null;
}

/** Why `file` couldn't be read, in words (never an errno code like ENOENT; qa-4 words). */
export function unreadableFile(file, cause) {
  if (cause?.code === "ENOENT") return `there is no file ${file}`;
  if (cause?.code === "EISDIR") return `${file} is a folder: pass the .openbots.json file the app exported`;
  if (cause?.code === "EACCES" || cause?.code === "EPERM") return `OpenBots isn't allowed to read ${file}`;
  return `${file} can't be read`;
}

export async function signCommand(file, values, { say, die, sshKeygen = "ssh-keygen", tmpRoot = os.tmpdir() }) {
  if (!file) die("sign takes a share file: openbots sign <name>.openbots.json [--key ~/.ssh/id_ed25519] [--github <handle>]", "USAGE");
  const kit = await importKit("bot-kit/bots/signature");
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (cause) {
    die(unreadableFile(file, cause), "NOT_A_BOT_FILE");
  }
  const ready = kit.signableShareFile(text);
  // The file is the mistake (not JSON, not an exported Bot), never the key (qa-2 g-16).
  if (typeof ready === "string") die(`${file} can't be signed: ${ready}`, "NOT_A_BOT_FILE");
  const github = values.github ?? null;
  if (github !== null && kit.githubHandle(`github:${github}`) === null) die(`--github takes a GitHub user name, not ${JSON.stringify(github)}`, "USAGE");
  const key = signingKey(values.key);
  if (key === null || !fs.existsSync(key)) die(`no SSH key at ${key ?? "~/.ssh/id_ed25519"}: pass --key <private key, or a .pub held by ssh-agent>`, "SIGN_FAILED");
  const work = fs.mkdtempSync(path.join(tmpRoot, "openbots-sign-"));
  try {
    const payload = path.join(work, "spec.json");
    fs.writeFileSync(payload, ready.payload, { mode: 0o600 });
    // stdin and the terminal stay attached, so a passphrase prompt works.
    const run = spawnSync(sshKeygen, ["-Y", "sign", "-n", kit.SIGNATURE_NAMESPACE, "-f", key, payload], { stdio: ["inherit", "pipe", "pipe"], encoding: "utf8" });
    if (run.error) die(run.error.code === "ENOENT" ? `${sshKeygen} isn't installed here (it comes with OpenSSH 8.0 or newer)` : `couldn't run ${sshKeygen}`, "SIGN_FAILED");
    const signatureFile = `${payload}.sig`;
    if (run.status !== 0 || !fs.existsSync(signatureFile)) {
      const output = `${run.stderr ?? ""}${run.stdout ?? ""}`.trim();
      if (/unknown option -- Y|illegal option -- Y|usage: ssh-keygen/i.test(output)) die("signing needs OpenSSH 8.0 or newer (`ssh-keygen -Y sign`); this ssh-keygen is older", "SIGN_FAILED");
      die(`ssh-keygen couldn't sign: ${output.split("\n").slice(-3).join(" ") || `exit ${run.status}`}`, "SIGN_FAILED");
    }
    const entry = kit.signatureEntry(fs.readFileSync(signatureFile, "utf8"), github);
    const signed = kit.withSignature(ready.file, entry);
    const check = kit.checkSignatures(JSON.parse(signed).signatures, ready.file.spec);
    if (check.status !== "verified") die(`the new signature didn't verify (${check.status === "bad" ? check.reason : check.status === "unsupported" ? `${check.keyType} keys can't be checked yet: use an ed25519 or ecdsa-sha2-nistp256 key` : check.status}); the file is unchanged`, "SIGN_FAILED");
    const out = values.out ?? file;
    fs.writeFileSync(out, signed);
    say(`signed ${out} with ${check.keyType} ${check.fingerprint}`);
    say(
      github === null
        ? "the import preview shows the key's fingerprint; add --github <your user name> to have it check the key against your GitHub signing keys"
        : `the import preview looks this key up in @${github}'s GitHub signing keys: add it there once (Settings › SSH and GPG keys › New SSH key, key type Signing key)`,
    );
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}
