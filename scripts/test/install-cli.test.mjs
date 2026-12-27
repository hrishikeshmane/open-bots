import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { nodeNeeded, pathAdvice, SHIM_MARKER, shimText, uninstallShim } from "../install-cli.mjs";

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "install-cli.mjs");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-install-cli-home-"));
const env = { ...process.env, HOME: home, OPEN_BOTS_HOME: path.join(home, "state"), OPEN_BOTS_DEV: "", XDG_CACHE_HOME: "" };
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env });

describe("npm run install-cli (fresh-install QA FI-08)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-install-cli-"));
  after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  });
  const shim = path.join(dir, "bin", "openbots");

  it("writes an executable shim that runs this checkout's launcher, and it runs", () => {
    const result = run("--dir", path.join(dir, "bin"));
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /is not on your PATH: add `export PATH=/);
    // Runnable by its owner and writable by no one else; group and other read and run follow the
    // person's umask (0o755 under the usual 022, 0o700 under 077).
    const mode = fs.statSync(shim).mode;
    assert.equal(mode & 0o700, 0o700);
    assert.equal(mode & 0o022, 0);
    assert.ok(fs.readFileSync(shim, "utf8").includes(SHIM_MARKER));
    const help = spawnSync(shim, ["--help"], { encoding: "utf8" });
    assert.equal(help.status, 0, help.stderr);
    assert.match(help.stdout, /^openbots: runs OpenBots/);
  });

  it("names the startup file of the person's own shell first (a Mac's zsh was told ~/.bashrc first)", () => {
    const line = '`export PATH="/h/.local/bin:$PATH"`';
    assert.equal(pathAdvice("/h/.local/bin", { shell: "/bin/zsh", platform: "darwin" }), `/h/.local/bin is not on your PATH: add ${line} to ~/.zshrc, then open a new terminal`);
    assert.equal(pathAdvice("/h/.local/bin", { shell: "/usr/bin/zsh", platform: "linux" }), `/h/.local/bin is not on your PATH: add ${line} to ~/.zshrc, then open a new terminal`);
    assert.equal(pathAdvice("/h/.local/bin", { shell: "/bin/bash", platform: "linux" }), `/h/.local/bin is not on your PATH: add ${line} to ~/.bashrc, then open a new terminal`);
    // Terminal on a Mac starts a login shell, and a login bash reads ~/.bash_profile, not ~/.bashrc.
    assert.equal(pathAdvice("/h/.local/bin", { shell: "/opt/homebrew/bin/bash", platform: "darwin" }), `/h/.local/bin is not on your PATH: add ${line} to ~/.bash_profile, then open a new terminal`);
    assert.equal(pathAdvice("/h/.local/bin", { shell: "/usr/local/bin/fish", platform: "darwin" }), "/h/.local/bin is not on your PATH: add `fish_add_path /h/.local/bin` to ~/.config/fish/config.fish, then open a new terminal");
    for (const shell of ["", "/bin/tcsh", "/bin/sh"]) {
      assert.equal(pathAdvice("/h/.local/bin", { shell, platform: "linux" }), `/h/.local/bin is not on your PATH: add ${line} to your shell's rc file (~/.bashrc, ~/.zshrc), then open a new shell`);
    }
    // The command reads $SHELL itself.
    const zsh = spawnSync(process.execPath, [SCRIPT, "--dir", path.join(dir, "zsh-bin")], { encoding: "utf8", env: { ...env, SHELL: "/bin/zsh" } });
    assert.equal(zsh.status, 0, zsh.stderr);
    assert.match(zsh.stdout, /is not on your PATH: add `export PATH=".*zsh-bin:\$PATH"` to ~\/\.zshrc, then open a new terminal/);
  });

  it("never replaces a file it did not write (--force does), and uninstalls only its own", () => {
    fs.writeFileSync(shim, "#!/bin/sh\necho mine\n", { mode: 0o755 });
    const refused = run("--dir", path.join(dir, "bin"));
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /was not written by install-cli; pass --force/);
    assert.equal(run("--dir", path.join(dir, "bin"), "--uninstall").status, 1);
    assert.ok(fs.existsSync(shim));
    assert.equal(run("--dir", path.join(dir, "bin"), "--force").status, 0);
    const removed = run("--dir", path.join(dir, "bin"), "--uninstall");
    assert.equal(removed.status, 0, removed.stderr);
    assert.equal(fs.existsSync(shim), false);
    // The command is gone, so it says where the data stays and how to remove it.
    assert.match(removed.stdout, new RegExp(`your Bots, chats and sign-ins stay in ${path.join(home, "state")}`));
    assert.match(removed.stdout, /to remove them: chmod -R u\+w '.*\/state' && rm -rf '.*\/state'/);
  });

  it("won't remove the command while OpenBots runs or its service would start it at boot", () => {
    const base = { file: "/x/openbots", ours: true, exists: true, cacheDir: path.join(dir, "no-cache") };
    let removed = 0;
    const remove = () => (removed += 1);
    const running = uninstallShim({ ...base, remove, status: () => ({ running: true, supervisorPid: 42, root: "/s" }) });
    assert.equal(running.ok, false);
    assert.match(running.why, /still running \(supervisor pid 42\): run `openbots stop` first/);
    const left = uninstallShim({ ...base, remove, status: () => ({ running: false, supervisorPid: null, left: [43], root: "/s" }) });
    assert.deepEqual([left.ok, left.why], [false, "something of OpenBots still runs (pid 43): run `openbots stop` first, then this again"]);
    const service = uninstallShim({ ...base, remove, status: () => ({ running: false, service: { kind: "cron", name: "openbots", installed: true }, root: "/s" }) });
    assert.match(service.why, /cron service \(openbots\) would start it again at boot: run `openbots service uninstall` first/);
    assert.equal(removed, 0);
    const unknown = uninstallShim({ ...base, remove, status: () => null });
    assert.equal(unknown.ok, true);
    assert.match(unknown.lines.join("\n"), /whether OpenBots still runs is unknown/);
    const stopped = uninstallShim({ ...base, remove, status: () => ({ running: false, service: null, root: "/s" }) });
    assert.deepEqual(stopped.lines, ["removed /x/openbots", "your Bots, chats and sign-ins stay in /s", "to remove them: chmod -R u+w '/s' && rm -rf '/s'"]);
    assert.equal(removed, 2);
  });

  it("names the Node the checkout needs, from its package.json (never a number that drifts: it said Node 24)", () => {
    const root = path.resolve(import.meta.dirname, "..", "..");
    const engines = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).engines.node;
    const nvmrc = fs.readFileSync(path.join(root, ".nvmrc"), "utf8").trim();
    assert.equal(engines, `>=${nvmrc}`, "package.json's engines and .nvmrc name one version");
    assert.equal(nodeNeeded(root), `Node ${nvmrc} or newer`);
    assert.match(shimText("/x/openbots.mjs"), new RegExp(`node is not on PATH \\(OpenBots needs Node ${nvmrc.replaceAll(".", "\\.")} or newer\\)`));
  });

  it("quotes the launcher's path for sh", () => {
    assert.match(shimText("/a b/it's $x/openbots.mjs"), /exec node '\/a b\/it'\\''s \$x\/openbots\.mjs' "\$@"/);
  });
});

describe("setup knows the shim install-cli wrote (it told a person who had run it to run it again)", async () => {
  const { checkoutShimInstalled, INSTALL_CLI_SHIM_MARKER } = await import("../../apps/openbots/src/setup.mjs");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-shim-seen-"));
  after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const launcher = path.join(dir, "checkout", "apps", "openbots", "bin", "openbots.mjs");
  const file = path.join(dir, "bin", "openbots");

  it("uses the same marker", () => assert.equal(INSTALL_CLI_SHIM_MARKER, SHIM_MARKER));

  it("is the shim for this checkout's launcher, and nothing else is", () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    assert.equal(checkoutShimInstalled(path.dirname(file), launcher), false, "no file");
    fs.writeFileSync(file, shimText(launcher), { mode: 0o755 });
    assert.equal(checkoutShimInstalled(path.dirname(file), launcher), true);
    assert.equal(checkoutShimInstalled(path.dirname(file), path.join(dir, "other", "openbots.mjs")), false, "another checkout's shim");
    fs.writeFileSync(file, "#!/bin/sh\nexec something-else \"$@\"\n", { mode: 0o755 });
    assert.equal(checkoutShimInstalled(path.dirname(file), launcher), false, "a file install-cli didn't write");
    fs.rmSync(file);
    fs.writeFileSync(path.join(dir, "shim"), shimText(launcher));
    fs.symlinkSync(path.join(dir, "shim"), file);
    assert.equal(checkoutShimInstalled(path.dirname(file), launcher), false, "never through a link");
  });
});
