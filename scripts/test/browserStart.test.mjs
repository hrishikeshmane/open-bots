// browser.mjs always ends with a report on stdout, also when Chrome never starts: an e2e reads
// stdout as one, and a run that died first showed only "unreadable browser report".
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "node:test";

const BROWSER = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "qa", "browser.mjs");

describe("browser.mjs when Chrome does not start", { skip: process.platform === "win32" }, () => {
  let dir;
  before(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "browser-start-test-"));
  });
  after(() => fs.rmSync(dir, { recursive: true, force: true }));

  /** Runs browser.mjs against a stand-in Chrome (a shell script) with a short start allowance. */
  function run(name, body, startMs) {
    const chrome = path.join(dir, name);
    fs.writeFileSync(chrome, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    fs.chmodSync(chrome, 0o755);
    return spawnSync(process.execPath, [BROWSER, "--url", "about:blank"], {
      encoding: "utf8",
      timeout: 30_000,
      env: { ...process.env, OPEN_BOTS_CHROME: chrome, OPEN_BOTS_QA_CHROME_START_MS: String(startMs) },
    });
  }

  it("reports a Chrome that never prints its DevTools address, within the allowance it was given", () => {
    const started = Date.now();
    const result = run("silent", "exec sleep 20", 400);
    assert.equal(result.status, 1);
    assert.match(JSON.parse(result.stdout).error, /^Chrome did not start within 400 ms$/);
    assert.ok(Date.now() - started < 10_000, "it waited for the stand-in instead of its allowance");
  });

  it("reports a Chrome that exits at once, with what it printed", () => {
    const result = run("broken", "echo 'error while loading shared libraries: libnss3.so' >&2; exit 127", 20_000);
    assert.equal(result.status, 1);
    assert.match(JSON.parse(result.stdout).error, /^Chrome exited early: .*libnss3\.so/);
  });

  it("reports a Chrome that is not there", () => {
    const result = spawnSync(process.execPath, [BROWSER, "--url", "about:blank"], {
      encoding: "utf8",
      timeout: 30_000,
      env: { ...process.env, OPEN_BOTS_CHROME: path.join(dir, "missing"), OPEN_BOTS_QA_CHROME_START_MS: "20000" },
    });
    assert.equal(result.status, 1);
    assert.match(JSON.parse(result.stdout).error, /^Chrome could not be started: /);
  });

  it("gives Chrome a minute by default", () => {
    assert.match(fs.readFileSync(BROWSER, "utf8"), /OPEN_BOTS_QA_CHROME_START_MS\) \|\| 60_000/);
  });
});
