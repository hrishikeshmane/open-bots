// install.sh --no-setup, when the command's folder isn't on PATH, says what setup says: the one
// sentence src/pathAdvice.mjs writes for the person's $SHELL on this system (a Mac's zsh reads
// ~/.zshrc, a Mac's bash ~/.bash_profile and never ~/.bashrc), read from the release it just
// installed. It once printed "(~/.bashrc or ~/.zshrc)" for every shell. Run against a loopback copy
// of the release site (release-server.mjs) serving a stand-in package whose installSelf only puts
// itself in <state>/app/current, as the real one does.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

import { pathAdvice } from "../../apps/openbots/src/pathAdvice.mjs";

const repo = path.join(import.meta.dirname, "..", "..");
const hasCurl = spawnSync("curl", ["--version"], { encoding: "utf8" }).status === 0;
// This Node first: install.sh takes the first new-enough `node` on PATH, and downloads one otherwise.
const freePort = () =>
  new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject).listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
const nodeFirst = `${path.dirname(process.execPath)}${path.delimiter}/usr/bin${path.delimiter}/bin`;

describe("install.sh --no-setup names the startup file setup names", { skip: hasCurl ? false : "needs curl" }, () => {
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-path-line-")));
  const version = "9.9.7";
  let site = null;
  let base = "";
  before(async () => {
    const pkg = path.join(scratch, "tar", "package");
    fs.mkdirSync(path.join(pkg, "bin"), { recursive: true });
    fs.mkdirSync(path.join(pkg, "src"), { recursive: true });
    fs.writeFileSync(path.join(pkg, "package.json"), `{"name":"openbots","version":"${version}"}\n`);
    fs.writeFileSync(path.join(pkg, "bin", "openbots.mjs"), "process.exit(1);\n");
    fs.writeFileSync(path.join(pkg, "src", "paths.mjs"), "export const resolveLayout = () => ({});\n");
    // The real installSelf copies the package to <state>/app/versions/<v> and points app/current at it.
    fs.writeFileSync(
      path.join(pkg, "src", "setup.mjs"),
      [
        'import * as fs from "node:fs";',
        'import * as path from "node:path";',
        "export async function installSelf({ version }) {",
        '  const state = process.env.OPEN_BOTS_HOME;',
        '  const to = path.join(state, "app", "versions", version);',
        '  fs.cpSync(path.dirname(path.dirname(new URL(import.meta.url).pathname)), to, { recursive: true });',
        '  fs.symlinkSync(to, path.join(state, "app", "current"));',
        "}",
        "",
      ].join("\n"),
    );
    fs.copyFileSync(path.join(repo, "apps", "openbots", "src", "pathAdvice.mjs"), path.join(pkg, "src", "pathAdvice.mjs"));
    const download = path.join(scratch, "site", "download", `v${version}`);
    fs.mkdirSync(download, { recursive: true });
    const tgz = path.join(download, `openbots-${version}.tgz`);
    assert.equal(spawnSync("tar", ["-czf", tgz, "-C", path.join(scratch, "tar"), "package"]).status, 0);
    fs.writeFileSync(path.join(download, "SHA256SUMS"), `${crypto.createHash("sha256").update(fs.readFileSync(tgz)).digest("hex")}  openbots-${version}.tgz\n`);
    fs.writeFileSync(path.join(scratch, "site", "latest.json"), `{"tag_name": "v${version}"}\n`);
    const port = await freePort();
    site = spawn(process.execPath, [path.join(repo, "scripts", "qa", "release-server.mjs"), "--dir", path.join(scratch, "site"), "--port", String(port)], { stdio: ["ignore", "pipe", "inherit"] });
    await new Promise((resolve) => site.stdout.once("data", resolve));
    base = `http://127.0.0.1:${port}`;
  });
  after(() => {
    site?.kill("SIGTERM");
    fs.rmSync(scratch, { recursive: true, force: true });
  });

  // Run by sh, and by dash where there is one (Debian's and Ubuntu's sh; a Mac's sh is bash), with
  // no terminal: dash once exited 2 at install.sh's /dev/tty probe.
  // ksh too where there is one: another POSIX shell that isn't bash.
  const runners = ["sh", ...["/bin/dash", "/usr/bin/ksh"].filter((runner) => fs.existsSync(runner))];
  for (const [runner, shell] of runners.flatMap((runner) => ["/bin/zsh", "/bin/bash", "/usr/bin/fish", "/bin/sh"].map((shell) => [runner, shell]))) {
    it(`run by ${runner}, with SHELL=${shell}`, () => {
      const home = path.join(scratch, `home-${path.basename(runner)}-${path.basename(shell)}`);
      fs.mkdirSync(home);
      const run = spawnSync(runner, [path.join(repo, "install.sh"), "--no-setup"], {
        encoding: "utf8",
        timeout: 60_000,
        input: "",
        env: { HOME: home, PATH: nodeFirst, SHELL: shell, OPEN_BOTS_RELEASE_TEST_BASE_URL: base },
      });
      assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
      const said = pathAdvice(path.join(home, ".local", "bin"), { shell, platform: process.platform, home });
      assert.ok(run.stdout.split("\n").includes(`  ${said}.`), `expected "  ${said}." in:\n${run.stdout}`);
      assert.doesNotMatch(run.stdout, /~\/\.bashrc or ~\/\.zshrc/);
      // The next command comes last, after the line that puts it on PATH: run before it, it isn't found.
      const lines = run.stdout.trimEnd().split("\n");
      assert.equal(lines.at(-1), "Then run `openbots setup` to set it up.", run.stdout);
      assert.ok(lines.indexOf(`  ${said}.`) < lines.length - 1, run.stdout);
    });
  }
});
