// A first run off the straight road (qa-4 child `first`): what a bare `openbots` does after a setup
// stopped halfway or with its output piped, the sign-in link on a computer with no desktop, setup's
// live row in a narrow terminal, an old Node, and a command folder it can't write.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";

import { browserLauncher, NO_DESKTOP, SSH_SESSION } from "../src/browser.mjs";
import { bareCommand } from "../src/cli/bareCommand.mjs";
import { fitWidth, liveLine, nodeRefusal, pairingLinkLines, runSetup, writeCommand } from "../src/setup.mjs";
import { STATUS_WORDS } from "../src/statusWords.mjs";
import { scratchDir } from "./scratch.mjs";

describe("a bare openbots", () => {
  const release = { packaged: true, dev: false };
  it("is status on a set-up install, a checkout and the dev stack", () => {
    assert.deepEqual(bareCommand({ ...release, installed: true, started: true, terminal: true }), { command: "status" });
    assert.deepEqual(bareCommand({ ...release, installed: true, started: true, terminal: false }), { command: "status" });
    assert.deepEqual(bareCommand({ packaged: false, dev: false, installed: false, started: false, terminal: true }), { command: "status" });
    assert.deepEqual(bareCommand({ packaged: true, dev: true, installed: false, started: false, terminal: true }), { command: "status" });
  });

  it("at a terminal sets up a computer with nothing installed, and carries on a setup stopped before its first start", () => {
    assert.deepEqual(bareCommand({ ...release, installed: false, started: false, terminal: true }), { command: "setup" });
    // qa-4 f-11: Ctrl-C while the server unpacked; the version was copied already. It read `status`.
    assert.deepEqual(bareCommand({ ...release, installed: true, started: false, terminal: true }), { command: "setup" });
  });

  it("without a terminal changes nothing and says how to set it up (qa-4 f-04: output piped to a file)", () => {
    const fresh = bareCommand({ ...release, installed: false, started: false, terminal: false });
    assert.equal(fresh.command, null);
    assert.match(fresh.line, /^OpenBots isn't set up on this computer yet, and this isn't a terminal, so nothing was changed\. To set it up: run the same command in a terminal, or add `setup` to it\.$/);
    const halfway = bareCommand({ ...release, installed: true, started: false, terminal: false });
    assert.match(halfway.line, /setup didn't finish .* To finish: run the same command in a terminal, or add `setup` to it\.$/);
  });
});

describe("setup's sign-in link when no browser opened here", () => {
  const pairing = (reason) => ({ opened: false, link: "http://127.0.0.1:4883/pair#token=EXAMPLE", reason });
  it("says how to open it from your own computer over SSH, and on a computer with no desktop session (qa-4 f-03)", () => {
    // The reasons are browserLauncher's own: no desktop (no DISPLAY, no SSH) and an SSH session.
    assert.equal(browserLauncher({ platform: "linux", env: {}, wsl: null }).reason, NO_DESKTOP);
    assert.equal(browserLauncher({ platform: "linux", env: { SSH_CONNECTION: "192.0.2.1 50000 192.0.2.2 22" }, wsl: null }).reason, SSH_SESSION);
    for (const reason of [SSH_SESSION, NO_DESKTOP]) {
      const lines = pairingLinkLines(pairing(reason));
      assert.deepEqual(lines.slice(0, 2), ["Open this link in a browser on this computer within a minute to sign in (it works once):", "  http://127.0.0.1:4883/pair#token=EXAMPLE"]);
      assert.equal(lines[2], "From your own computer instead: openbots connect <this computer> (it opens the link there).", reason);
    }
  });

  it("says only the link where a browser is here but didn't open (or --print)", () => {
    assert.equal(pairingLinkLines(pairing(null)).length, 2);
    assert.equal(pairingLinkLines(pairing(undefined), "npm run openbots --").length, 2);
  });
});

/** The screen after `chunks` on a `cols`-wide terminal (autowrap; `\r`, `\n`, erase-line). */
function screen(chunks, cols) {
  const rows = [[]];
  let row = 0;
  let col = 0;
  let wrapNext = false;
  const text = chunks.join("");
  for (let index = 0; index < text.length; ) {
    if (text.startsWith("\x1b[2K", index)) {
      rows[row] = [];
      index += 4;
      continue;
    }
    const char = String.fromCodePoint(text.codePointAt(index));
    index += char.length;
    if (char === "\r") [col, wrapNext] = [0, false];
    else if (char === "\n") [row, col, wrapNext] = [row + 1, 0, false];
    else {
      if (wrapNext) [row, col, wrapNext] = [row + 1, 0, false];
      rows[row] ??= [];
      rows[row][col] = char;
      col += 1;
      if (col === cols) [col, wrapNext] = [cols - 1, true];
    }
    rows[row] ??= [];
  }
  return rows.map((each) => [...each].map((char) => char ?? " ").join("").trimEnd()).filter((each) => each !== "");
}

describe("setup's live row", () => {
  it("never wraps in a 40-column terminal, so the row it replaces leaves nothing behind (qa-4 f-12)", () => {
    const written = [];
    const row = liveLine((text) => written.push(text), { columns: () => 40 });
    row.show("  … Bots' commands  getting the tools they run with");
    row.show("  … Running         starting");
    row.clear();
    written.push("  ✓ Running         http://127.0.0.1:80\n");
    assert.deepEqual(screen(written, 40), ["  ✓ Running         http://127.0.0.1:80"]);
  });

  it("cuts to the width with an ellipsis, and leaves a line that fits (or an unknown width) as it is", () => {
    assert.equal(fitWidth("abcdefghij", 8), "abcdef…");
    assert.equal([...fitWidth("  … Bots' commands  getting the tools they run with", 40)].length, 39);
    assert.equal(fitWidth("short", 40), "short");
    assert.equal(fitWidth("a line with no terminal width", undefined), "a line with no terminal width");
    assert.equal(fitWidth("ünïcödé ✓ 日本語のパス", 8), "ünïcöd…");
  });
});

describe("setup on an old Node", () => {
  it("is refused by its version alone, so the CLI can ask before installing anything (qa-4 f-17)", () => {
    assert.equal(nodeRefusal("18.20.2"), "OpenBots needs Node 24.13.1 or newer, and this is Node 18.20.2.");
    assert.equal(nodeRefusal("24.11.0"), "OpenBots needs Node 24.13.1 or newer, and this is Node 24.11.0.");
    assert.equal(nodeRefusal("24.13.1"), null);
    assert.equal(nodeRefusal("26.12.1"), null);
  });

  it("stops with NODE_TOO_OLD, whose next step says how to get a newer Node (qa-4 f-14)", async () => {
    const own = Object.getOwnPropertyDescriptor(process.versions, "node");
    Object.defineProperty(process.versions, "node", { ...own, value: "18.20.2" });
    try {
      const said = [];
      const result = await runSetup({ layout: { root: "/nonexistent" }, values: {}, version: "0.0.0-test", out: (line) => said.push(line) });
      assert.equal(result.ok, false);
      assert.deepEqual(result.failure, { message: `OpenBots needs Node 24.13.1 or newer, and this is Node 18.20.2.`, word: "NODE_TOO_OLD" });
    } finally {
      Object.defineProperty(process.versions, "node", own);
    }
    assert.match(STATUS_WORDS.NODE_TOO_OLD, /Get Node.*one-line installer, which brings its own Node/);
    assert.doesNotMatch(STATUS_WORDS.SETUP_FAILED, /^Read the message, fix what it names, then run `openbots setup` again\.$/, "a person on npx has no `openbots` yet");
  });
});

describe("setup's command folder", () => {
  it("says a folder it can't write as that, with --bin-dir, never as a raw EACCES on a temp file (qa-4 f-16)", () => {
    const bin = path.join(scratchDir("first-run-bin-"), "bin");
    fs.mkdirSync(bin, { mode: 0o555 });
    const refused = (code) => () => {
      throw Object.assign(new Error(`${code}: permission denied, open '${bin}/openbots.tmp-1'`), { code });
    };
    for (const code of ["EACCES", "EPERM", "EROFS"]) {
      assert.throws(() => writeCommand(bin, {}, refused(code)), (error) => {
        assert.equal(error.message, `can't put the openbots command in ${bin}: that folder isn't writable here. Make it writable, or pick another folder with --bin-dir <folder> (or OPEN_BOTS_BIN_DIR)`);
        assert.equal(error.cause.code, code);
        return true;
      });
    }
    // Anything else is not this folder's fault: it goes on as it was.
    assert.throws(() => writeCommand(bin, {}, refused("ENOSPC")), /^Error: ENOSPC/);
    fs.chmodSync(bin, 0o755);
  });
});

describe("the command a person is told to run next", () => {
  it("is `openbots` on every layout but the dev stack, a clone run through its shim too (never chosen by PACKAGED)", async () => {
    const { cliSpelling } = await import("../src/setup.mjs");
    // These tests run from a checkout (PACKAGED is false), which is exactly a clone's `openbots setup`.
    assert.equal(cliSpelling({ dev: false }), "openbots");
    assert.equal(cliSpelling({ dev: true }), "npm run openbots --");
    const src = path.join(import.meta.dirname, "..", "src");
    const files = fs.readdirSync(src, { recursive: true }).filter((name) => String(name).endsWith(".mjs"));
    const spelledByPackaged = files.filter((name) => /PACKAGED\s*\?\s*["'`]openbots|PACKAGED\s*\?\s*["'`]npm run openbots/.test(fs.readFileSync(path.join(src, String(name)), "utf8")));
    assert.deepEqual(spelledByPackaged, [], "a checkout's shim runs on the install's layout: spell by layout.dev");
  });
});

describe("a clone's `openbots start` before its `openbots setup`", () => {
  it("names `openbots setup`, not the dev stack's `npm run setup` (which fills another state folder)", async () => {
    const { setupHint } = await import("../src/runtime.mjs");
    // A checkout's launcher folder has no pin file (a package's has): injected, so the suite run
    // against a packed launcher reads the same.
    const checkout = scratchDir("hint-checkout");
    // With the install's layout (a clone's shim) it is `openbots setup`; only the dev stack's is `npm run setup`.
    assert.match(setupHint({ dev: false }, checkout), /^run `openbots setup`/);
    assert.equal(setupHint({ dev: true }, checkout), "in a checkout run `npm run setup`");
    // A package is always `openbots setup`, whatever the layout says.
    const packaged = scratchDir("hint-pkg");
    fs.writeFileSync(path.join(packaged, "t3-pin.json"), "{}");
    assert.match(setupHint({ dev: true }, packaged), /^run `openbots setup`/);
  });
});
