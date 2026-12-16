// install.sh at a terminal (onboarding-2, after T3 Code's own installer): while it looks the release
// up it says so on one line that the next line replaces, and a download's finished progress bar is
// wiped, so a person reads only lines that mean something. Run in a real pseudo-terminal (script(1))
// against a loopback copy of the release site (release-server.mjs) serving a file that is not an
// OpenBots package: the installer downloads it with its bar, checks it, and stops before running anything.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

const repo = path.join(import.meta.dirname, "..", "..");
const hasScript = process.platform === "linux" && spawnSync("script", ["--version"], { encoding: "utf8" }).status === 0;
const hasCurl = spawnSync("curl", ["--version"], { encoding: "utf8" }).status === 0;

const freePort = () =>
  new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject).listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

describe("install.sh at a terminal", { skip: !hasScript || !hasCurl ? "needs script(1) from util-linux and curl" : false }, () => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-install-sh-"));
  let site = null;
  after(() => {
    site?.kill("SIGTERM");
    fs.rmSync(scratch, { recursive: true, force: true });
  });

  it("says it is finding the release on a line it then clears, and leaves no finished progress bar", async () => {
    const version = "9.9.9";
    const dir = path.join(scratch, "site");
    const download = path.join(dir, "download", `v${version}`);
    fs.mkdirSync(download, { recursive: true });
    // Not an OpenBots package: install.sh checks it, finds no launcher inside, and stops.
    const tgz = path.join(download, `openbots-${version}.tgz`);
    const tarDir = path.join(scratch, "tar");
    fs.mkdirSync(path.join(tarDir, "package"), { recursive: true });
    fs.writeFileSync(path.join(tarDir, "package", "README"), "x".repeat(200_000));
    assert.equal(spawnSync("tar", ["-czf", tgz, "-C", tarDir, "package"]).status, 0);
    fs.writeFileSync(path.join(download, "SHA256SUMS"), `${crypto.createHash("sha256").update(fs.readFileSync(tgz)).digest("hex")}  openbots-${version}.tgz\n`);
    fs.writeFileSync(path.join(dir, "latest.json"), `{"tag_name": "v${version}"}\n`);
    const port = await freePort();
    site = spawn(process.execPath, [path.join(repo, "scripts", "qa", "release-server.mjs"), "--dir", dir, "--port", String(port)], { stdio: ["ignore", "pipe", "inherit"] });
    await new Promise((resolve) => site.stdout.once("data", resolve));
    const home = path.join(scratch, "home");
    fs.mkdirSync(home);
    const run = spawnSync("script", ["-qfec", `sh ${JSON.stringify(path.join(repo, "install.sh"))} --no-setup`, "/dev/null"], {
      encoding: "utf8",
      timeout: 60_000,
      env: { HOME: home, PATH: process.env.PATH, TERM: "xterm-256color", OPEN_BOTS_RELEASE_TEST_BASE_URL: `http://127.0.0.1:${port}` },
    });
    const raw = run.stdout;
    assert.match(raw, /isn't an OpenBots release: nothing was installed/, raw);
    // The step line was drawn, and cleared (erase-line) before the next line.
    assert.match(raw, /Finding the newest release\.\.\.\r\x1b\[2K/u);
    // What stays on screen, by a tiny terminal: a newline moves down, a carriage return starts the
    // line over, ESC[1A moves up, ESC[2K clears the line; other escapes are dropped.
    const screen = [""];
    let row = 0;
    for (const token of raw.match(/\x1b\[[0-9;?]*[A-Za-z]|\r|\n|[^\x1b\r\n]+/gu) ?? []) {
      if (token === "\n") {
        row += 1;
        if (screen[row] === undefined) screen[row] = "";
      } else if (token === "\r") screen[row] = screen[row].length > 0 ? `\u0000${screen[row]}` : "";
      else if (token === "\x1b[1A") row = Math.max(0, row - 1);
      else if (token === "\x1b[2K") screen[row] = "";
      else if (!token.startsWith("\x1b")) screen[row] = screen[row].startsWith("\u0000") ? token : `${screen[row]}${token}`;
    }
    const lines = screen.map((line) => line.replace(/^\u0000/u, "")).filter((line) => line.trim() !== "");
    assert.ok(!lines.some((line) => /#{10,}|100\.0%/u.test(line)), `a finished progress bar was left: ${JSON.stringify(lines)}`);
    assert.ok(!lines.some((line) => /Finding the newest release/u.test(line)), JSON.stringify(lines));
    assert.match(lines[0], /^Installing OpenBots 9\.9\.9/u, JSON.stringify(lines));
  });

  it("says how to carry on when Ctrl-C stops it mid-download, and leaves no state folder it made", async () => {
    const version = "9.9.8";
    // A release whose package never finishes downloading: the installer is in its progress bar when Ctrl-C comes.
    let started;
    const downloading = new Promise((resolve) => (started = resolve));
    const slow = http.createServer((request, response) => {
      if (request.url.endsWith("/releases/latest")) return response.end(`{"tag_name": "v${version}"}\n`);
      if (request.url.endsWith("/SHA256SUMS")) return response.end(`${"a".repeat(64)}  openbots-${version}.tgz\n`);
      if (request.url.endsWith(".tgz")) {
        response.writeHead(200, { "content-length": String(10_000_000) });
        response.write(Buffer.alloc(100_000));
        return started();
      }
      response.writeHead(404).end();
    });
    await new Promise((resolve) => slow.listen(0, "127.0.0.1", resolve));
    const home = path.join(scratch, "home-stopped");
    fs.mkdirSync(home);
    const run = spawn("script", ["-qfec", `sh ${JSON.stringify(path.join(repo, "install.sh"))} --no-setup`, "/dev/null"], {
      env: { HOME: home, PATH: process.env.PATH, TERM: "xterm-256color", OPEN_BOTS_RELEASE_TEST_BASE_URL: `http://127.0.0.1:${slow.address().port}` },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let raw = "";
    run.stdout.on("data", (chunk) => (raw += chunk));
    const ended = new Promise((resolve) => run.once("exit", (code) => resolve(code)));
    try {
      await Promise.race([downloading, ended]);
      // The terminal's Ctrl-C (script(1) passes it to the pseudo-terminal, whose line discipline signals the job).
      run.stdin.write("\x03");
      const code = await Promise.race([ended, new Promise((resolve) => setTimeout(() => resolve("no exit within 20 s"), 20_000))]);
      assert.equal(code, 130, raw);
      assert.match(raw, /Install stopped\. Run the same command again to carry on\./u, raw);
      assert.ok(!fs.existsSync(path.join(home, ".openbots")), "the state folder this run made is gone");
    } finally {
      if (run.exitCode === null) run.kill("SIGTERM");
      slow.closeAllConnections();
      slow.close();
    }
  });
});
