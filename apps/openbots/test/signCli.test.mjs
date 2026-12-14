// `openbots sign` (signCli.mjs) with a stand-in ssh-keygen: the system's may predate `-Y sign`.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";

import { importKit } from "../src/kit.mjs";
import { REPO_ROOT } from "../src/paths.mjs";
import { signCommand, signingKey } from "../src/signCli.mjs";
import { scratchDir } from "./scratch.mjs";

const scratch = () => scratchDir("openbots-sign-test-");

/** An ssh-keygen that answers `-Y sign … -f <key> <file>` the way OpenSSH does (bot-kit's test signer). */
function standIn(dir, { old = false } = {}) {
  const file = path.join(dir, "ssh-keygen");
  const helper = path.join(REPO_ROOT, "packages/bot-kit/src/bots/signature.testing.ts");
  fs.writeFileSync(
    file,
    old
      ? "#!/bin/sh\necho 'unknown option -- Y' >&2\necho 'usage: ssh-keygen [-q] [-b bits]' >&2\nexit 1\n"
      : `#!/usr/bin/env node
import * as fs from "node:fs";
import { makeSshSignature } from ${JSON.stringify(helper)};
const args = process.argv.slice(2);
const target = args.at(-1);
const namespace = args[args.indexOf("-n") + 1];
fs.writeFileSync(target + ".sig", makeSshSignature(5, fs.readFileSync(target), namespace).armored);
`,
    { mode: 0o755 },
  );
  return file;
}

async function shareFile(dir) {
  const { specIntegrity } = await import(path.join(REPO_ROOT, "packages/bot-kit/src/domain/digest.ts"));
  const spec = { specVersion: 1, id: "tester", version: "1.0.0", name: "Tester" };
  const file = path.join(dir, "tester-1.0.0.openbots.json");
  fs.writeFileSync(file, JSON.stringify({ openbot: 1, spec, integrity: specIntegrity(spec), exportedAt: "2026-10-18T00:00:00.000Z" }, null, 2));
  return file;
}

const io = () => {
  const lines = [];
  return {
    lines,
    say: (line) => lines.push(line),
    die: (message) => {
      throw new Error(message);
    },
  };
};

describe("openbots sign", () => {
  it("says a file that isn't an exported Bot is the mistake, never the key (qa-2 g-16)", async () => {
    const dir = scratch();
    const file = path.join(dir, "notes.txt");
    fs.writeFileSync(file, "not json");
    const words = [];
    const die = (message, word) => {
      words.push(word);
      throw new Error(message);
    };
    await assert.rejects(signCommand(file, {}, { say: () => {}, die }), /can't be signed/);
    await assert.rejects(signCommand(path.join(dir, "missing.openbots.json"), {}, { say: () => {}, die }), (error) => error.message === `there is no file ${path.join(dir, "missing.openbots.json")}` && !/ENOENT/.test(error.message));
    await assert.rejects(signCommand(dir, {}, { say: () => {}, die }), /is a folder: pass the \.openbots\.json file the app exported$/);
    assert.deepEqual(words, ["NOT_A_BOT_FILE", "NOT_A_BOT_FILE", "NOT_A_BOT_FILE"]);
  });

  it("adds a verified SSH signature naming the GitHub account", async () => {
    const dir = scratch();
    const key = path.join(dir, "id_ed25519");
    fs.writeFileSync(key, "stand-in", { mode: 0o600 });
    const file = await shareFile(dir);
    const out = io();
    // Its own temp root, so another run's signing scratch in the shared temp dir can't show here.
    const tmpRoot = scratch();
    await signCommand(file, { key, github: "ana" }, { ...out, sshKeygen: standIn(dir), tmpRoot });
    const signed = JSON.parse(fs.readFileSync(file, "utf8"));
    const kit = await importKit("bot-kit/bots/signature");
    assert.deepEqual(kit.checkSignatures(signed.signatures, signed.spec).status, "verified");
    assert.equal(signed.signatures[0].identity, "github:ana");
    assert.equal(signed.signatures[0].namespace, "open-bots.dev/botspec@1");
    assert.match(out.lines[0], /^signed .* with ssh-ed25519 SHA256:/);
    // No signing scratch left behind.
    assert.deepEqual(fs.readdirSync(tmpRoot), []);
  });

  it("refuses a changed file, a bad handle and an ssh-keygen without -Y", async () => {
    const dir = scratch();
    const key = path.join(dir, "id_ed25519");
    fs.writeFileSync(key, "stand-in");
    const file = await shareFile(dir);
    const changed = JSON.parse(fs.readFileSync(file, "utf8"));
    changed.spec.name = "Changed";
    const changedFile = path.join(dir, "changed.openbots.json");
    fs.writeFileSync(changedFile, JSON.stringify(changed));
    await assert.rejects(signCommand(changedFile, { key }, { ...io(), sshKeygen: standIn(dir) }), /doesn't match its spec/);
    await assert.rejects(signCommand(file, { key, github: "-nope" }, { ...io(), sshKeygen: standIn(dir) }), /GitHub user name/);
    const oldDir = scratch();
    await assert.rejects(signCommand(file, { key }, { ...io(), sshKeygen: standIn(oldDir, { old: true }) }), /OpenSSH 8\.0 or newer/);
    assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).signatures, undefined);
  });

  it("finds ~/.ssh/id_ed25519 by default and expands ~ in --key", () => {
    const home = scratch();
    assert.equal(signingKey(undefined, home), null);
    fs.mkdirSync(path.join(home, ".ssh"));
    fs.writeFileSync(path.join(home, ".ssh", "id_ecdsa"), "");
    assert.equal(signingKey(undefined, home), path.join(home, ".ssh", "id_ecdsa"));
    fs.writeFileSync(path.join(home, ".ssh", "id_ed25519"), "");
    assert.equal(signingKey(undefined, home), path.join(home, ".ssh", "id_ed25519"));
    assert.equal(signingKey("~/keys/k", home), path.join(home, "keys", "k"));
  });
});
