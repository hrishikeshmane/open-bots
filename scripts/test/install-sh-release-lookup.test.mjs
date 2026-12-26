// install.sh finds the newest version when GitHub's API refuses the address it runs from (it answers
// one address 60 times an hour, and an office or a CI runner shares one): it takes the version's name
// from the releases feed, and only then. --dry-run against a loopback copy of the release site
// (scripts/qa/release-server.mjs), so nothing is downloaded or written.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

const repo = path.join(import.meta.dirname, "..", "..");
const hasCurl = spawnSync("curl", ["--version"], { encoding: "utf8" }).status === 0;

describe("install.sh when GitHub's release list refuses this address", { skip: hasCurl ? false : "needs curl" }, () => {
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

  /** The installer's --dry-run, and what it asked the site for. `refused`: what release-server.mjs's refused.json holds. `feed`: the feed's links, newest first (null: no feed). */
  const plan = ({ refused, feed }) => {
    fs.rmSync(path.join(dir, "requests.log"), { force: true });
    fs.rmSync(path.join(dir, "refused.json"), { force: true });
    fs.rmSync(path.join(dir, "releases.atom"), { force: true });
    if (refused) fs.writeFileSync(path.join(dir, "refused.json"), JSON.stringify(refused));
    if (feed) fs.writeFileSync(path.join(dir, "releases.atom"), `<feed>\n  <link type="text/html" rel="alternate" href="${base}/releases"/>\n${feed.map((href) => `  <entry>\n    <link rel="alternate" type="text/html" href="${href}"/>\n    <content type="html">${base}/releases/tag/v8.8.8</content>\n  </entry>\n`).join("")}</feed>\n`);
    const home = path.join(scratch, "home");
    const run = spawnSync("sh", [path.join(repo, "install.sh"), "--dry-run"], { encoding: "utf8", env: { HOME: home, PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin`, OPEN_BOTS_RELEASE_TEST_BASE_URL: base }, timeout: 60_000 });
    assert.deepEqual(fs.readdirSync(home), [], "nothing is written");
    return { ...run, asked: fs.readFileSync(path.join(dir, "requests.log"), "utf8").trim().split("\n") };
  };
  const list = ["GET /releases/latest", "GET /api/releases?per_page=30"];

  it("takes the version from the releases feed", () => {
    const run = plan({ refused: { "/api/": 403 }, feed: [`${base}/releases/tag/v0.6.0-alpha.13`, `${base}/releases/tag/v0.6.0-alpha.12`] });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /^OpenBots 0\.6\.0-alpha\.13 for .*the newest prerelease/);
    assert.equal(run.stderr, "");
    assert.deepEqual(run.asked, [...list, "GET /releases.atom"]);
  });

  it("takes only this repository's release pages with a release version", () => {
    const run = plan({ refused: { "/api/": 403 }, feed: ["https://github.com/o/other/releases/tag/v9.0.0", `${base}/releases/tag/nightly`, `${base}/releases/tag/v9.0`, `${base}/releases/tag/v9.0.0/../x`, `${base}/releases/tag/v0.6.0-alpha.12`] });
    assert.match(run.stdout, /^OpenBots 0\.6\.0-alpha\.12 for /);
  });

  it("never asks the feed when the list answers", () => {
    const run = plan({ refused: null, feed: [`${base}/releases/tag/v0.6.0-alpha.13`] });
    assert.match(run.stdout, /^OpenBots 0\.6\.0-alpha\.1 for /);
    assert.deepEqual(run.asked, list);
  });

  it("asks the feed on a 429 too, and never on another failure", () => {
    const feed = [`${base}/releases/tag/v0.6.0-alpha.13`];
    assert.match(plan({ refused: { "/api/": 429 }, feed }).stdout, /^OpenBots 0\.6\.0-alpha\.13 for /);
    const broken = plan({ refused: { "/api/": 410 }, feed });
    assert.equal(broken.status, 1);
    assert.match(broken.stderr, /couldn't reach GitHub's release list: check your connection/);
    assert.deepEqual(broken.asked, list);
  });

  it("says GitHub limits an address when its newest-release page refuses it", () => {
    const run = plan({ refused: { "/releases/latest": 403 }, feed: null });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /^openbots install: http:\/\/127\.0\.0\.1:\d+ refused to answer \(it limits how often one address may ask\): wait a while, or pass --version X\n$/);
  });

  it("says what to do when the feed names none either", () => {
    for (const feed of [null, []]) {
      const run = plan({ refused: { "/api/": 403 }, feed });
      assert.equal(run.status, 1);
      assert.match(run.stderr, /^openbots install: GitHub's release list didn't answer \(it limits how often one address may ask\): wait a while, or pass --version X/);
      assert.equal(run.stderr.trim().split("\n").length, 1);
    }
  });
});
