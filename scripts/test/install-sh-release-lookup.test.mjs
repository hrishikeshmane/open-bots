// install.sh finds the newest version when GitHub's API refuses the address it runs from (it answers
// one address 60 times an hour, and an office or a CI runner shares one) or doesn't answer: the
// releases feed names the versions, and the highest one that is really there is taken. --dry-run
// against a loopback copy of the release site (scripts/qa/release-server.mjs): nothing is written.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

import { newerVersion } from "../../apps/openbots/src/install.mjs";

const repo = path.join(import.meta.dirname, "..", "..");
const hasCurl = spawnSync("curl", ["--version"], { encoding: "utf8" }).status === 0;
const hasWget = spawnSync("wget", ["--version"], { encoding: "utf8" }).status === 0;

describe("install.sh when GitHub's release list refuses this address or doesn't answer", { skip: hasCurl ? false : "needs curl" }, () => {
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-lookup-")));
  const dir = path.join(scratch, "site");
  let site = null;
  let base = "";
  before(async () => {
    fs.mkdirSync(dir);
    fs.mkdirSync(path.join(scratch, "home"));
    const port = await new Promise((resolve, reject) => {
      const server = net.createServer();
      server.once("error", reject).listen(0, "127.0.0.1", () => {
        const { port } = server.address();
        server.close(() => resolve(port));
      });
    });
    site = spawn(process.execPath, [path.join(repo, "scripts", "qa", "release-server.mjs"), "--dir", dir, "--port", String(port)], { stdio: ["ignore", "pipe", "inherit"] });
    await new Promise((resolve, reject) => {
      site.stdout.once("data", resolve);
      site.once("exit", (code) => reject(new Error(`the release site exited ${code}`)));
    });
    base = `http://127.0.0.1:${port}`;
    fs.writeFileSync(path.join(dir, "latest.json"), "{}\n"); // no stable release
    fs.writeFileSync(path.join(dir, "releases.json"), JSON.stringify([{ url: "https://api.github.com/repos/o/r/releases/1", tag_name: "v0.6.0-alpha.1", draft: false }]));
  });
  after(async () => {
    if (site && site.exitCode === null) {
      const gone = new Promise((resolve) => site.once("exit", resolve));
      site.kill("SIGTERM");
      await gone;
    }
    fs.rmSync(scratch, { recursive: true, force: true });
  });

  /**
   * The installer's --dry-run, and what it asked the site for. `refused`: what release-server.mjs's
   * refused.json holds. `feed`: the feed's versions or whole links, in its order (null: no feed).
   * `there`: the releases with files; `bare`: those with a SHA256SUMS that lists what isn't there;
   * `unlisted`: those with files their SHA256SUMS doesn't list.
   */
  const plan = ({ refused = { "/api/": 403 }, feed = null, there = [], bare = [], unlisted = [], args = [], path: pathValue = `${path.dirname(process.execPath)}:/usr/bin:/bin` }) => {
    for (const name of ["requests.log", "refused.json", "releases.atom", "download"]) fs.rmSync(path.join(dir, name), { recursive: true, force: true });
    if (refused) fs.writeFileSync(path.join(dir, "refused.json"), JSON.stringify(refused));
    for (const version of [...there, ...bare, ...unlisted]) {
      const files = [`openbots-${version}.tgz`, `OpenBots-${version}-x86_64.AppImage`, `OpenBots-${version}-arm64.AppImage`, `OpenBots-${version}-arm64-mac.zip`];
      const release = path.join(dir, "download", `v${version}`);
      fs.mkdirSync(release, { recursive: true });
      fs.writeFileSync(path.join(release, "SHA256SUMS"), unlisted.includes(version) ? `${"a".repeat(64)}  other.tgz\n` : files.map((file) => `${"a".repeat(64)}  ${file}\n`).join(""));
      if (!bare.includes(version)) for (const file of files) fs.writeFileSync(path.join(release, file), "bytes");
    }
    const links = (feed ?? []).map((entry) => (entry.includes("/") ? entry : `${base}/releases/tag/v${entry}`));
    if (feed) fs.writeFileSync(path.join(dir, "releases.atom"), `<feed>\n  <link type="text/html" rel="alternate" href="${base}/releases"/>\n${links.map((href) => `  <entry>\n    <link rel="alternate" type="text/html" href="${href}"/>\n    <content type="html">${base}/releases/tag/v8.8.8</content>\n  </entry>\n`).join("")}</feed>\n`);
    const home = path.join(scratch, "home");
    const run = spawnSync("/bin/sh", [path.join(repo, "install.sh"), "--dry-run", ...args], { encoding: "utf8", env: { HOME: home, PATH: pathValue, OPEN_BOTS_RELEASE_TEST_BASE_URL: base }, timeout: 60_000 });
    assert.deepEqual(fs.readdirSync(home), [], "nothing is written");
    return { ...run, picked: /^OpenBots (\S+) /.exec(run.stdout)?.[1] ?? null, asked: fs.readFileSync(path.join(dir, "requests.log"), "utf8").trim().split("\n") };
  };
  const list = ["GET /releases/latest", "GET /api/releases?per_page=30"];
  const wayOut = /^openbots install: GitHub didn't say which release is the newest \(it limits how often one address may ask\): wait a while, or name the version from http\S+: sh -s -- --version X\n$/;

  it("takes the highest version the feed names, not the first, and looks that its files are there", () => {
    const run = plan({ feed: ["0.6.0-alpha.9", "0.6.0-alpha.14", "0.6.0-alpha.13"], there: ["0.6.0-alpha.9", "0.6.0-alpha.13", "0.6.0-alpha.14"] });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /^OpenBots 0\.6\.0-alpha\.14 for .*the newest prerelease/);
    assert.equal(run.stderr, "");
    const at = "/releases/download/v0.6.0-alpha.14";
    assert.deepEqual(run.asked, [...list, "GET /releases.atom", `GET ${at}/SHA256SUMS`, `HEAD ${at}/openbots-0.6.0-alpha.14.tgz`]);
  });

  it("orders versions as `openbots update` does", () => {
    const versions = ["1.0.0-alpha", "1.0.0-alpha.1", "1.0.0-alpha.beta", "1.0.0-rc.2", "1.0.0-rc.10", "1.0.0", "1.0.1-qa.1", "1.2.0", "1.10.0", "1.10.0-B", "1.10.0-a"];
    for (const [index, one] of versions.entries()) {
      for (const other of versions.slice(index + 1)) {
        const higher = newerVersion(one, other) ? one : other;
        const { picked } = plan({ feed: [one, other], there: [one, other] });
        assert.equal(picked, higher, `${one} and ${other}`);
      }
    }
  });

  it("never takes a name without files: a bare tag, a draft, a file SHA256SUMS lists that isn't there, or one it doesn't list", () => {
    assert.equal(plan({ feed: ["0.6.0-alpha.16", "0.6.0-alpha.15", "0.6.0-alpha.14", "0.6.0-alpha.13"], there: ["0.6.0-alpha.13"], bare: ["0.6.0-alpha.15"], unlisted: ["0.6.0-alpha.14"] }).picked, "0.6.0-alpha.13");
    const none = plan({ feed: ["0.6.0-alpha.16"] });
    assert.equal(none.status, 1);
    assert.match(none.stderr, wayOut);
  });

  it("looks for the app's own file with --app", () => {
    const run = plan({ feed: ["0.6.0-alpha.13"], there: ["0.6.0-alpha.13"], args: ["--app"] });
    assert.equal(run.status, 0, run.stderr);
    const file = run.asked.at(-1);
    assert.match(file, /^HEAD .*\/OpenBots-0\.6\.0-alpha\.13-/);
    assert.ok(run.stdout.includes(file.slice("HEAD ".length)), "the file it would download");
  });

  it("takes only this repository's release pages with a release version", () => {
    const run = plan({ feed: ["https://github.com/o/other/releases/tag/v9.0.0", `${base}/releases/tag/nightly`, `${base}/releases/tag/v9.0`, `${base}/releases/tag/v9.0.0/../x`, `${base}/releases/tag/v9.0.0-$(id)`, `9.0.0-${"a".repeat(64)}`, "0.6.0-alpha.12"], there: ["9.0.0", "0.6.0-alpha.12"] });
    assert.equal(run.picked, "0.6.0-alpha.12");
    assert.ok(!run.asked.some((line) => line.includes("v9")), run.asked.join(" | "));
  });

  it("never asks the feed when the list answers", () => {
    const run = plan({ refused: null, feed: ["0.6.0-alpha.13"], there: ["0.6.0-alpha.13"] });
    assert.equal(run.picked, "0.6.0-alpha.1");
    assert.deepEqual(run.asked, list);
  });

  it("asks the feed when the list doesn't answer, whatever the status", () => {
    assert.equal(plan({ refused: { "/api/": 410 }, feed: ["0.6.0-alpha.13"], there: ["0.6.0-alpha.13"] }).picked, "0.6.0-alpha.13");
  });

  it("never takes an older version because GitHub didn't say whether the highest is there", () => {
    const run = plan({ refused: { "/api/": 403, "/releases/download/v0.6.0-alpha.14/": 403 }, feed: ["0.6.0-alpha.14", "0.6.0-alpha.13"], there: ["0.6.0-alpha.14", "0.6.0-alpha.13"] });
    assert.equal(run.status, 1);
    assert.match(run.stderr, wayOut);
  });

  it("says what to do in one line when both refuse, or the feed names none", () => {
    for (const given of [{ refused: { "/api/": 403, "/releases.atom": 403 } }, { feed: [] }, { feed: null }]) {
      const run = plan(given);
      assert.equal(run.status, 1);
      assert.match(run.stderr, wayOut);
    }
  });

  it("says GitHub limits an address when its newest-release page refuses it", () => {
    const run = plan({ refused: { "/releases/latest": 403 } });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /^openbots install: http:\/\/127\.0\.0\.1:\d+ refused to answer \(it limits how often one address may ask\): wait a while, or pass --version X\n$/);
  });

  it("does the same with wget alone", { skip: hasWget ? false : "needs wget" }, () => {
    // The tools install.sh uses, without curl.
    const bin = path.join(scratch, "bin");
    fs.mkdirSync(bin);
    for (const name of ["awk", "cat", "cut", "dirname", "getconf", "grep", "head", "ldd", "ls", "mkdir", "readlink", "rm", "sed", "sha256sum", "shasum", "sleep", "tail", "tar", "tr", "uname", "wget"]) {
      const at = ["/usr/bin", "/bin"].map((folder) => path.join(folder, name)).find((file) => fs.existsSync(file));
      if (at) fs.symlinkSync(at, path.join(bin, name));
    }
    fs.symlinkSync(process.execPath, path.join(bin, "node"));
    const run = plan({ feed: ["0.6.0-alpha.16", "0.6.0-alpha.13"], there: ["0.6.0-alpha.13"], path: bin });
    assert.equal(run.picked, "0.6.0-alpha.13", run.stderr);
    assert.match(plan({ refused: { "/api/": 403, "/releases.atom": 403 }, path: bin }).stderr, wayOut);
  });
});
