// Two processes writing a channel's redaction list (channels/journal.mjs, `<channels>/redact.json`):
// the launcher adds the keys of a deleted Bot's messages (`requestRedaction`), and the journal's
// writer (the gateway, its own process) cuts those lines and then clears the list (`applyRedaction`).
// A clear that wrote back the list it read before the launcher's addition dropped that addition: the
// second Bot's messages stayed word for word in this computer's journal. One lock orders the list's
// writes, and a clear removes only the keys it applied.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { after, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { applyRedaction, readJournal, REDACT_FILE, requestRedaction, surfaceFile } from "../src/channels/journal.mjs";

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src");
/** How long the held writer waits for `go` before it goes on anyway. */
const HOLD_MS = 1_500;

const roots = [];
after(() => roots.forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

function channelsDir() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-redact-")));
  roots.push(root);
  const dir = path.join(root, "channels");
  fs.mkdirSync(path.join(dir, "journal"), { recursive: true, mode: 0o700 });
  return { root, dir };
}

const line = (seq, key, text) => ({ v: 1, seq, key, eventId: null, kind: "owner", text, receivedAt: new Date().toISOString(), source: "socket" });

function writeJournal(dir, surface, lines) {
  fs.writeFileSync(path.join(dir, "journal", `${surface}.jsonl`), lines.map((entry) => `${JSON.stringify(entry)}\n`).join(""), { mode: 0o600 });
}

/**
 * The gateway's `applyRedaction` in another process, held until `go` (at most HOLD_MS) at `at`:
 * "beforeClear" (it cut the journal, before it clears the list) or "beforeClearWrite" (it read the
 * list to clear it, before it writes it back).
 */
function heldApply(dir, surface, signals, at = "beforeClear") {
  const code = `
    import * as fs from "node:fs";
    const { applyRedaction } = await import(${JSON.stringify(pathToFileURL(path.join(SRC, "channels/journal.mjs")).href)});
    const nap = new Int32Array(new SharedArrayBuffer(4));
    const hold = () => {
      fs.writeFileSync(${JSON.stringify(signals.ready)}, String(process.pid));
      const until = Date.now() + ${HOLD_MS};
      while (!fs.existsSync(${JSON.stringify(signals.go)}) && Date.now() < until) Atomics.wait(nap, 0, 0, 20);
    };
    const cut = applyRedaction(${JSON.stringify(dir)}, ${JSON.stringify(surface)}, { [${JSON.stringify(at)}]: hold });
    process.stdout.write(String(cut));
  `;
  const child = spawn(process.execPath, ["--input-type=module", "-e", code], { stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk) => (stdout += chunk));
  child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
  return new Promise((resolve) => child.once("close", (exitCode) => resolve({ exitCode, stdout, stderr })));
}

async function until(what, check, deadlineMs = 30_000) {
  const deadline = Date.now() + deadlineMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`${what} never happened in ${deadlineMs} ms`);
    await sleep(10);
  }
}

for (const surface of ["slack", "telegram"]) {
  describe(`a ${surface} redaction asked for while the gateway applies another`, () => {
    it("is kept and applied: no word of the second Bot's messages stays in the journal", async () => {
      const { root, dir } = channelsDir();
      writeJournal(dir, surface, [line(1, "k1", "first bot's words"), line(2, "k2", "second bot's words"), line(3, "k3", "a third bot's words")]);
      // The first Bot is deleted: its line's key is listed, and the gateway is told to apply it.
      requestRedaction(dir, surface, ["k1"]);
      const signals = { ready: path.join(root, "ready"), go: path.join(root, "go") };
      const applying = heldApply(dir, surface, signals);
      await until("the gateway cut the journal", () => fs.existsSync(signals.ready));
      // The second Bot is deleted while the gateway has not cleared the list yet.
      requestRedaction(dir, surface, ["k2"]);
      fs.writeFileSync(signals.go, "1");
      const applied = await applying;
      assert.equal(applied.exitCode, 0, applied.stderr);
      assert.equal(applied.stdout, "1", "the gateway cut the first Bot's line");
      const listed = JSON.parse(fs.readFileSync(path.join(dir, surfaceFile(REDACT_FILE, surface)), "utf8"))[surface] ?? [];
      assert.deepEqual(listed, ["k2"], "the second Bot's key is still to be applied");
      // The gateway's next redact (the one the second delete sent).
      assert.equal(applyRedaction(dir, surface), 1);
      const text = fs.readFileSync(path.join(dir, "journal", `${surface}.jsonl`), "utf8");
      assert.doesNotMatch(text, /first bot's words|second bot's words/);
      assert.match(text, /a third bot's words/, "nothing else is cut");
      assert.deepEqual(
        readJournal(dir, surface).map((entry) => [entry.key, entry.kind]),
        [
          ["k1", "redacted"],
          ["k2", "redacted"],
          ["k3", "owner"],
        ],
      );
    });
  });
}

describe("a redaction asked for while the gateway writes the cleared list", () => {
  it("waits for that write and is kept", async () => {
    const { root, dir } = channelsDir();
    writeJournal(dir, "slack", [line(1, "k1", "first bot's words"), line(2, "k2", "second bot's words")]);
    requestRedaction(dir, "slack", ["k1"]);
    const signals = { ready: path.join(root, "ready"), go: path.join(root, "go") };
    // Held for less than this process waits (it can't send go while it waits for the lock).
    const applying = heldApply(dir, "slack", signals, "beforeClearWrite");
    await until("the gateway read the list to clear it", () => fs.existsSync(signals.ready));
    requestRedaction(dir, "slack", ["k2"], { lockWaitMs: 30_000 });
    fs.writeFileSync(signals.go, "1");
    const applied = await applying;
    assert.equal(applied.exitCode, 0, applied.stderr);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, REDACT_FILE), "utf8")).slack ?? [], ["k2"]);
    assert.equal(applyRedaction(dir, "slack"), 1);
    assert.doesNotMatch(fs.readFileSync(path.join(dir, "journal", "slack.jsonl"), "utf8"), /second bot's words/);
  });
});

describe("a redaction while another process holds the list", () => {
  it("is refused with a reason after a short wait, and the list is left as it was", async () => {
    const { dir } = channelsDir();
    requestRedaction(dir, "slack", ["k1"]);
    const lock = path.join(dir, `${REDACT_FILE}.lock`);
    const holder = spawn(process.execPath, ["-e", `require("fs").writeFileSync(${JSON.stringify(lock)}, process.pid + " held " + new Date().toISOString() + "\\n"); setInterval(() => {}, 1000);`], { stdio: "ignore" });
    try {
      await until("the holder took the lock", () => fs.existsSync(lock) && fs.readFileSync(lock, "utf8").startsWith(`${holder.pid} `));
      const before = fs.readFileSync(path.join(dir, REDACT_FILE), "utf8");
      const started = Date.now();
      assert.throws(() => requestRedaction(dir, "slack", ["k2"], { lockWaitMs: 200 }), /timed out waiting/);
      assert.ok(Date.now() - started < 2_000, `gave up in ${Date.now() - started} ms`);
      assert.equal(fs.readFileSync(path.join(dir, REDACT_FILE), "utf8"), before);
    } finally {
      holder.kill();
    }
    await new Promise((resolve) => (holder.exitCode !== null || holder.signalCode !== null ? resolve() : holder.once("exit", resolve)));
  });
});
