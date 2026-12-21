// Two processes setting up a managed Executor for the first time at once (the CLI's `openbots
// executor setup` or `openbots setup`, and the launcher's Turn on): each mints the API key and the
// vault's encryption key when they are missing (control/executor.mjs ensureManagedKeys). Both saw
// "missing" and both wrote, so the last write won: a sidecar already started on the first key
// would, on its next restart, find another key and could no longer open the vault (every app
// sign-in lost). A key is now minted only where none exists (link(2)); the other keeps it.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { after, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { ensureManagedKeys } from "../src/control/executor.mjs";

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src");
const HOLD_MS = 5_000;

const roots = [];
after(() => roots.forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

async function until(what, check, deadlineMs = 30_000) {
  const deadline = Date.now() + deadlineMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`${what} never happened in ${deadlineMs} ms`);
    await sleep(10);
  }
}

describe("the managed Executor's keys, minted by two processes at once", () => {
  it("are minted once: the process that found them missing second keeps the first one's", async () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-keys-")));
    roots.push(root);
    const paths = { executorDir: path.join(root, "executor") };
    const signals = { ready: path.join(root, "ready"), go: path.join(root, "go") };
    // The CLI's setup: it found no keys and is about to write them.
    const code = `
      import * as fs from "node:fs";
      const { ensureManagedKeys } = await import(${JSON.stringify(pathToFileURL(path.join(SRC, "control/executor.mjs")).href)});
      const nap = new Int32Array(new SharedArrayBuffer(4));
      let held = false;
      const hold = () => {
        if (held) return;
        held = true;
        fs.writeFileSync(${JSON.stringify(signals.ready)}, String(process.pid));
        const until = Date.now() + ${HOLD_MS};
        while (!fs.existsSync(${JSON.stringify(signals.go)}) && Date.now() < until) Atomics.wait(nap, 0, 0, 20);
      };
      process.stdout.write(JSON.stringify(ensureManagedKeys(${JSON.stringify(paths)}, { beforeMint: hold })));
    `;
    const child = spawn(process.execPath, ["--input-type=module", "-e", code], { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
    const exited = new Promise((resolve) => child.once("close", resolve));
    await until("the other process found the keys missing", () => fs.existsSync(signals.ready));
    // The launcher's Turn on mints them, and starts Executor with them.
    const ours = ensureManagedKeys(paths);
    assert.equal(ours.minted, true);
    const used = { api: fs.readFileSync(ours.keyFile, "utf8"), vault: fs.readFileSync(ours.encryptionKeyFile, "utf8") };
    fs.writeFileSync(signals.go, "1");
    assert.equal(await exited, 0, stderr);
    assert.equal(fs.readFileSync(ours.keyFile, "utf8"), used.api, "the API key Executor was started with is still the one on disk");
    assert.equal(fs.readFileSync(ours.encryptionKeyFile, "utf8"), used.vault, "the vault's key is still the one on disk");
    assert.equal(JSON.parse(stdout).minted, false, "the second process minted nothing");
    for (const file of [ours.keyFile, ours.encryptionKeyFile]) assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.deepEqual(fs.readdirSync(path.dirname(ours.keyFile)).sort(), ["api.key", "encryption.key"], "no temp file left");
  });
});
