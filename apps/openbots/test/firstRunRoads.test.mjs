// A first run off the straight road: what a bare `openbots` does after a setup
// stopped halfway or with its output piped, the sign-in link on a computer with no desktop, setup's
// live row in a narrow terminal, an old Node, and a command folder it can't write.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";

import { browserLauncher, NO_DESKTOP, SSH_SESSION } from "../src/browser.mjs";
import { bareCommand } from "../src/cli/bareCommand.mjs";
import { channelsLine } from "../src/cli/status.mjs";
import { openHttps } from "../src/compatFetch.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { fitWidth, liveLine, nodeRefusal, pairingLinkLines, runSetup, SETUP_STOPPED, writeCommand } from "../src/setup.mjs";
import { holdSetupInterrupt, releaseSetupInterrupt, setupInterruptHeld, setupStoppedLine } from "../src/setupInterrupt.mjs";
import { STATUS_WORDS } from "../src/statusWords.mjs";
import { ensureSandboxTools } from "../src/toolsCli.mjs";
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
    // Ctrl-C while the server unpacked; the version was copied already. It read `status`.
    assert.deepEqual(bareCommand({ ...release, installed: true, started: false, terminal: true }), { command: "setup" });
  });

  it("without a terminal changes nothing and says how to set it up (output piped to a file)", () => {
    const fresh = bareCommand({ ...release, installed: false, started: false, terminal: false });
    assert.equal(fresh.command, null);
    assert.match(fresh.line, /^OpenBots isn't set up on this computer yet, and this isn't a terminal, so nothing was changed\. To set it up: run the same command in a terminal, or add `setup` to it\.$/);
    const halfway = bareCommand({ ...release, installed: true, started: false, terminal: false });
    assert.match(halfway.line, /setup didn't finish .* To finish: run the same command in a terminal, or add `setup` to it\.$/);
  });
});

describe("setup's sign-in link when no browser opened here", () => {
  const pairing = (reason) => ({ opened: false, link: "http://127.0.0.1:4883/pair#token=EXAMPLE", reason });
  it("says how to open it from your own computer over SSH, and on a computer with no desktop session", () => {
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
  it("never wraps in a 40-column terminal, so the row it replaces leaves nothing behind", () => {
    const written = [];
    const row = liveLine((text) => written.push(text), { columns: () => 40 });
    row.show("  … Bots' commands  getting the tools they run with");
    row.show("  … Running         starting");
    row.clear();
    written.push("  ✓ Running         http://127.0.0.1:80\n");
    assert.deepEqual(screen(written, 40), ["  ✓ Running         http://127.0.0.1:80"]);
  });

  it("is cleared before a step ends the process with its own failure, so the error starts a line of its own", async () => {
    // A start that finds no web app dies from inside setup (the CLI's die runs its beforeDie hooks, then writes the error).
    const written = [];
    const liveRow = liveLine((text) => written.push(text), { columns: () => 80 });
    const beforeDie = [];
    const layout = resolveLayout({ dev: false, env: { ...process.env, OPEN_BOTS_HOME: path.join(scratchDir("first-run-die-"), "state"), OPEN_BOTS_DEV: "0" } });
    let hooksWhileRunning = -1;
    await runSetup({
      layout,
      version: "9.9.9",
      values: {},
      interactive: true,
      liveRow,
      beforeDie,
      out: (line = "") => written.push(`${line}\n`),
      ports: { t3: 4001, web: 4002, control: 4003 },
      portsProblem: async () => {
        hooksWhileRunning = beforeDie.length;
        liveRow.show("  … Running         starting");
        for (const hook of [...beforeDie].reverse()) hook("the web app isn't built in this checkout yet");
        written.push("[openbots] error: the web app isn't built in this checkout yet\n");
        return "Port 4001 is in use by another program.";
      },
    });
    assert.equal(hooksWhileRunning, 1, "setup gives the CLI one hook while it runs");
    assert.deepEqual(beforeDie, [], "and takes it back when it ends");
    assert.ok(screen(written, 80).includes("[openbots] error: the web app isn't built in this checkout yet"), JSON.stringify(screen(written, 80)));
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
  it("is refused by its version alone, so the CLI can ask before installing anything", () => {
    assert.equal(nodeRefusal("18.20.2"), "OpenBots needs Node 24.13.1 or newer, and this is Node 18.20.2.");
    assert.equal(nodeRefusal("24.11.0"), "OpenBots needs Node 24.13.1 or newer, and this is Node 24.11.0.");
    assert.equal(nodeRefusal("24.13.1"), null);
    assert.equal(nodeRefusal("26.12.1"), null);
  });

  it("stops with NODE_TOO_OLD, whose next step says how to get a newer Node", async () => {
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
  it("says a folder it can't write as that, with --bin-dir, never as a raw EACCES on a temp file", () => {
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

/**
 * One whole `openbots setup` on stand-ins: nothing downloaded, started or asked of a launcher. The
 * state dir is deeper than the Bots' sandbox sockets allow, so the sandbox and browser steps say
 * that and touch nothing on this computer; apps are off (`--no-apps`); `--quiet` opens nothing.
 */
async function setupOnStandIns(over = () => ({})) {
  const root = path.join(scratchDir("first-run-setup-"), "d".repeat(120));
  const layout = resolveLayout({ dev: false, env: { ...process.env, OPEN_BOTS_HOME: root, OPEN_BOTS_DEV: "0" } });
  const lines = [];
  let up = false;
  const result = await runSetup({
    layout,
    version: "9.9.9",
    values: { "bin-dir": path.join(root, "bin"), "no-apps": true, quiet: true },
    interactive: true,
    askYes: async () => true,
    ports: { t3: 4001, web: 4002, control: 4003 },
    webUrl: "http://127.0.0.1:4002",
    portsProblem: async () => null,
    installServer: async () => ({ installed: false, version: "1.0.0", dir: path.join(root, "runtime") }),
    installSelf: async () => ({ changes: [], active: "9.9.9", shim: { conflict: null, file: path.join(root, "bin", "openbots") } }),
    running: async () => up,
    startServer: async () => ((up = true), undefined),
    verifyTargets: async () => {
      throw new Error("no launcher in this test");
    },
    service: { status: () => ({ kind: null, installed: false, problems: [] }) },
    serviceRefusal: "a test",
    runsHere: false,
    out: (line = "") => lines.push(line),
    ...over(() => (up = true)),
  });
  return { result, lines };
}

describe("setup while its new launcher doesn't answer yet", () => {
  /** A setup whose sign-in step waits for the launcher, as cli/pairing.mjs does: `onLauncherWait`'s words, said by `said`. */
  const waiting = async (over = {}) => {
    let said = null;
    return setupOnStandIns((bringUp) => ({
      startServer: async () => (bringUp(), true),
      values: { "bin-dir": "/nowhere/bin", "no-apps": true },
      onLauncherWait: (say) => (said = say),
      pairing: async () => (said("busy"), { opened: true }),
      ...over,
    }));
  };

  it("at a terminal it is setup's own live row, taken away when it answers, and no line stays", async () => {
    const written = [];
    const { lines } = await waiting({ liveRow: liveLine((text) => written.push(text), { columns: () => 80 }) });
    const row = "\r\x1b[2K  … Sign-in         OpenBots is still getting ready";
    assert.ok(written.includes(row), JSON.stringify(written));
    assert.equal(written[written.indexOf(row) + 1], "\r\x1b[2K");
    assert.doesNotMatch(lines.join("\n"), /busy|still getting ready/);
  });

  it("with no line to redraw, one plain line in setup's own list", async () => {
    const { lines } = await waiting();
    assert.deepEqual(lines.filter((line) => /still|busy/.test(line)), ["    OpenBots is still getting ready …"]);
  });
});

describe("setup's last words", () => {
  const ending = async (over = {}) => {
    const { lines } = await setupOnStandIns((bringUp) => ({
      startServer: async () => (bringUp(), true),
      values: { "bin-dir": "/nowhere/bin", "no-apps": true },
      pairing: async () => ({ opened: true }),
      ...over,
    }));
    return lines.slice(lines.findIndex((line) => line.startsWith("OpenBots is open in your browser")) + 1);
  };

  it("always on off: what that means and the command that keeps it on, then what to type next time, a line each", async () => {
    assert.deepEqual(await ending(), ["It runs until this computer restarts. To keep it on: openbots service install", "Next time: openbots open"]);
  });

  it("always on already: only what to type next time", async () => {
    assert.deepEqual(await ending({ service: { status: () => ({ kind: "systemd-user", installed: true, problems: [], name: "openbots" }), install: async () => ({ changed: false, kind: "systemd-user", name: "openbots", linger: [] }) } }), ["Next time: openbots open"]);
  });
});

describe("setup where Bots' commands can't run in a sandbox and the distro has no packages", () => {
  /** The row setup says it in, on a Linux computer of `arch` with no working bubblewrap: nothing of this computer's own is asked. */
  const row = async (arch) => {
    const own = Object.getOwnPropertyDescriptor(process, "platform");
    Object.defineProperty(process, "platform", { ...own, value: "linux" });
    try {
      const root = path.join(scratchDir("st-"), "s");
      const answers = [];
      const { lines } = await setupOnStandIns(() => ({
        layout: resolveLayout({ dev: false, env: { ...process.env, OPEN_BOTS_HOME: root, OPEN_BOTS_DEV: "0" } }),
        osRelease: () => ({ ID: "amzn", VERSION_ID: "2" }),
        sandboxSupport: () => ({ available: false, missing: ["bubblewrap"], warnings: [], binaries: {}, fix: null }),
        // Setup's own decision, for that computer: no tool works in a trial, and nothing is downloaded.
        sandboxTools: async (layout, options) => {
          const fails = () => "no user namespaces in this test";
          const answer = await ensureSandboxTools(layout, { ...options, arch, platform: "linux", trials: { bwrap: fails, socat: fails }, fetchImpl: () => assert.fail("nothing is downloaded"), log: () => {} });
          answers.push(answer.action);
          return answer;
        },
      }));
      return { answers, line: lines.find((line) => line.startsWith("  ! Bots' commands")) ?? "" };
    } finally {
      Object.defineProperty(process, "platform", own);
    }
  };

  it("on arm64, which OpenBots has no tools for, gives the guide and never `openbots tools install`", async () => {
    const { answers, line } = await row("arm64");
    assert.deepEqual(answers, ["unsupported"]);
    assert.match(line, /can't run safely here yet: see https:\S+, then `openbots setup` again$/);
    assert.doesNotMatch(line, /tools install/);
  });

  it("where OpenBots has tools that didn't run, gives the command first, then the guide", async () => {
    const { answers, line } = await row("x64");
    assert.deepEqual(answers, ["trial-failed"]);
    assert.match(line, /run `openbots tools install` \(if it says they can't run here, see https:\S+\), then `openbots setup` again$/);
  });
});

describe("setup on a Mac without Apple's command line tools", () => {
  /** One setup as on a Mac (process.platform), short state dir, every Mac tool stood in or refused. */
  const onMac = async (devTools) => {
    const own = Object.getOwnPropertyDescriptor(process, "platform");
    Object.defineProperty(process, "platform", { ...own, value: "darwin" });
    try {
      const root = path.join(scratchDir("mt-"), "s");
      const layout = resolveLayout({ dev: false, env: { ...process.env, OPEN_BOTS_HOME: root, OPEN_BOTS_DEV: "0" } });
      const lines = [];
      const asked = [];
      await runSetup({
        layout,
        version: "9.9.9",
        values: { "bin-dir": path.join(root, "bin"), "no-apps": true, quiet: true },
        interactive: true,
        askYes: async () => true,
        ports: { t3: 4001, web: 4002, control: 4003 },
        webUrl: "http://127.0.0.1:4002",
        portsProblem: async () => null,
        installServer: async () => ({ installed: false, version: "1.0.0", dir: path.join(root, "runtime") }),
        installSelf: async () => ({ changes: [], active: "9.9.9", shim: { conflict: null, file: path.join(root, "bin", "openbots") } }),
        running: async () => true,
        startServer: async () => false,
        verifyTargets: async () => {
          throw new Error("no launcher in this test");
        },
        service: { status: () => ({ kind: null, installed: false, problems: [] }) },
        serviceRefusal: "a test",
        runsHere: false,
        devTools: (options) => (asked.push(options.platform), devTools()),
        out: (line = "") => lines.push(line),
      });
      return { lines, asked };
    } finally {
      Object.defineProperty(process, "platform", own);
    }
  };

  it("says a Bot's git and python3 can't run, and the one command that installs the tools", async () => {
    const { lines, asked } = await onMac(() => ({ state: "missing", dir: null }));
    assert.deepEqual(asked, ["darwin"]);
    assert.ok(lines.includes("  ! Mac tools       Apple's command line tools aren't installed, so a Bot's git can't run (nor python3, unless you installed one of your own): run `xcode-select --install` once (no restart needed)"), lines.join("\n"));
  });

  it("says nothing of them when they are there, or when it can't tell", async () => {
    for (const state of ["ok", "unknown"]) {
      const { lines } = await onMac(() => ({ state, dir: null }));
      assert.ok(!lines.some((line) => line.includes("Mac tools")), `${state}: ${lines.join("\n")}`);
    }
  });
});

describe("setup when another setup started OpenBots first", () => {
  it("says it is running, not that it started it", async () => {
    const { result, lines } = await setupOnStandIns((bringUp) => ({ startServer: async () => (bringUp(), false) }));
    assert.equal(result.ok, true);
    assert.ok(!result.changes.includes("started"), result.changes.join(", "));
    // A person at a terminal reads the Running row: it was news to this setup.
    assert.ok(lines.includes("  ✓ Running         http://127.0.0.1:4002, on this computer only"), lines.join("\n"));
  });

  it("a start of its own still says started", async () => {
    const { result, lines } = await setupOnStandIns((bringUp) => ({ startServer: async () => (bringUp(), true) }));
    assert.ok(result.changes.includes("started"));
    assert.ok(lines.includes("  ✓ Running         http://127.0.0.1:4002, on this computer only"));
  });
});

describe("Ctrl-C during setup", () => {
  it("clears the live row and says how to carry on, in one line, then exits 130", async () => {
    const written = [];
    const exits = [];
    const before = process.listenerCount("SIGINT");
    const lines = [];
    await setupOnStandIns(() => ({
      out: (line = "") => lines.push(line),
      liveRow: liveLine((text) => written.push(text), { columns: () => 80 }),
      // What was on the terminal when it exited: the row's erase came first (the stand-in exit lets setup go on).
      exit: (code) => exits.push({ code, written: [...written], lines: [...lines] }),
      installServer: async (options) => {
        options.log("unpacking");
        process.emit("SIGINT");
        return { installed: false, version: "1.0.0", dir: "/nowhere" };
      },
    }));
    assert.equal(exits.length, 1);
    assert.equal(exits[0].code, 130);
    assert.deepEqual(exits[0].written, ["\r\x1b[2K  … Server          getting it ready", "\r\x1b[2K"], "the live row is erased before the line");
    assert.deepEqual(exits[0].lines, ["OpenBots 9.9.9", SETUP_STOPPED]);
    assert.equal(SETUP_STOPPED, "Setup stopped. Run the same command again to carry on.");
    assert.equal(process.listenerCount("SIGINT"), before, "the handler goes with the setup");
  });

  it("a Ctrl-C once setup has started OpenBots says it keeps running and what the same command finishes; before that, the plain line", async () => {
    // Read at the Ctrl-C from the computer (openBotsUp), never from how far setup got: a Ctrl-C
    // inside the start before the supervisor exists is still the plain line.
    const stopped = async (beforeUp) => {
      const lines = [];
      const exits = [];
      let alive = false;
      await setupOnStandIns((bringUp) => ({
        out: (line = "") => lines.push(line),
        exit: (code) => exits.push(code),
        openBotsUp: () => alive,
        startServer: async () => {
          if (beforeUp) process.emit("SIGINT");
          alive = true;
          bringUp();
          if (!beforeUp) process.emit("SIGINT");
          return true;
        },
      }));
      return { line: lines.find((line) => line.startsWith("Setup stopped")), exits };
    };
    const after = await stopped(false);
    assert.deepEqual(after.exits, [130]);
    assert.equal(after.line, "Setup stopped; OpenBots keeps running. Run the same command again to finish setting it up, or `openbots stop` to stop it.");
    assert.equal(after.line, setupStoppedLine({ running: true }));
    const before = await stopped(true);
    assert.deepEqual(before.exits, [130]);
    assert.equal(before.line, SETUP_STOPPED);
    // The dev stack's spelling of the command.
    assert.match(setupStoppedLine({ running: true, cli: "npm run openbots --" }), /`npm run openbots -- stop`/);
    // A check that cannot answer says the plain line (true either way), never a throw out of the handler.
    const lines = [];
    await setupOnStandIns(() => ({
      out: (line = "") => lines.push(line),
      exit: () => {},
      openBotsUp: () => {
        throw new Error("no /proc");
      },
      startServer: async () => (process.emit("SIGINT"), true),
    }));
    assert.ok(lines.includes(SETUP_STOPPED), lines.join("\n"));
  });

  it("a Ctrl-C during a synchronous step (the server's unpack) stops setup before the next step starts anything", async () => {
    const order = [];
    await setupOnStandIns((bringUp) => ({
      exit: (code) => order.push(`exit ${code}`),
      installServer: async () => {
        // Resumed from a file read (the loop's poll phase, as the download's last chunk is), then a
        // real SIGINT, then work that never returns to the loop (tar and patchelf run synchronously).
        await fs.promises.stat(import.meta.filename);
        process.kill(process.pid, "SIGINT");
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
        order.push("unpacked");
        return { installed: true, version: "1.0.0", dir: "/nowhere" };
      },
      startServer: async () => (order.push("start"), bringUp(), true),
    }));
    assert.deepEqual(order.slice(0, 2), ["unpacked", "exit 130"], order.join(", "));
  });

  it("setup's own handler takes Ctrl-C over from the launcher's first one (one line, the live row cleared first)", async () => {
    holdSetupInterrupt();
    let held;
    try {
      await setupOnStandIns(() => ({
        installServer: async () => {
          held = setupInterruptHeld();
          return { installed: false, version: "1.0.0", dir: "/nowhere" };
        },
      }));
    } finally {
      releaseSetupInterrupt();
    }
    assert.equal(held, false);
  });

  it("a Ctrl-C that a step's child died of reads as a stop, not as that step's failure", async () => {
    const order = [];
    const lines = [];
    await setupOnStandIns(() => ({
      out: (line = "") => lines.push(line),
      exit: (code) => order.push(`exit ${code}`),
      installServer: async () => {
        process.kill(process.pid, "SIGINT");
        throw new Error("the chat server archive t3.tar.gz doesn't unpack: tar: interrupted");
      },
    }));
    assert.deepEqual(order, ["exit 130"]);
    assert.ok(lines.includes(SETUP_STOPPED), lines.join("\n"));
  });
});

describe("setup when the server's download gets no answer", () => {
  const offline = async () => {
    throw Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("getaddrinfo ENOTFOUND github.com"), { code: "ENOTFOUND" }) });
  };
  it("says UPSTREAM_FAILED (check the network, then try again), not a setup to fix", async () => {
    const { result } = await setupOnStandIns(() => ({ installServer: () => openHttps("https://github.com/x/releases/download/v1/server.tar.gz", { fetchImpl: offline }) }));
    assert.equal(result.ok, false);
    assert.deepEqual(result.failure, { message: "The server couldn't be installed: couldn't reach github.com (no network? ENOTFOUND)", word: "UPSTREAM_FAILED" });
    assert.match(STATUS_WORDS.UPSTREAM_FAILED, /check the network, then try again/);
  });
  it("a download that did answer, but wrongly, stays SETUP_FAILED", async () => {
    const { result } = await setupOnStandIns(() => ({ installServer: async () => { throw new Error("https://github.com/x: HTTP 404"); } }));
    assert.equal(result.failure.word, "SETUP_FAILED");
  });
});

describe("status in a checkout before `npm run setup`", () => {
  const missing = (surface) => ({ surface, error: "Cannot find package 'effect' imported from /home/sam/open-bots/packages/bot-kit/src/domain/botSpec.ts" });
  it("says what to run, never a missing module and its path", () => {
    const line = channelsLine([missing("slack"), missing("telegram")], { packaged: false });
    assert.equal(line, "channels: can't be read until this checkout is set up: run `npm run setup`");
    assert.doesNotMatch(line, /effect|\/home\//);
  });
  it("leaves every other channels line as it was", () => {
    const fine = [{ surface: "slack", connected: false }, { surface: "telegram", connected: false }];
    assert.equal(channelsLine(fine, { packaged: false }), "channels: Slack not connected; Telegram not connected");
    // An installed copy brings its dependencies: a missing one there is a broken install, said as it is.
    assert.match(channelsLine([missing("slack"), missing("telegram")], { packaged: true }), /^channels: Slack can't be read \(Cannot find package/);
  });
});
