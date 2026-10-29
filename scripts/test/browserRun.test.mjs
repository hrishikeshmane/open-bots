// An e2e's browser run never blocks the e2e's own loop (scripts/lib/browserRun.mjs): its stub model
// answers from the same process while the tab waits for the reply (codex-honesty-e2e F).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import { createServer } from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

import { runBrowser } from "../lib/browserRun.mjs";

/** A stand-in browser.mjs: asks the URL it is given (the tab's model call) and reports the answer. */
const STAND_IN = `
const url = process.argv[2];
const reply = await fetch(url, { signal: AbortSignal.timeout(Number(process.argv[3])) }).then((r) => r.text()).catch((error) => null);
process.stdout.write(JSON.stringify({ evals: [reply], pageErrors: [] }));
`;

describe("runBrowser", () => {
  let dir;
  let script;
  let server;
  let url;
  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "browser-run-test-"));
    script = path.join(dir, "browser.mjs");
    fs.writeFileSync(script, STAND_IN);
    server = createServer((_request, response) => response.end("Hello from the stub."));
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    url = `http://127.0.0.1:${server.address().port}/v1/responses`;
  });
  after(() => {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("lets this process's stub answer while the browser runs", async () => {
    const report = await runBrowser([url, "5000"], { script });
    assert.deepEqual(report, { evals: ["Hello from the stub."], pageErrors: [] });
  });

  it("control: a blocking run (the old browse) never gets the stub's answer", () => {
    const report = JSON.parse(execFileSync(process.execPath, [script, url, "1500"], { encoding: "utf8" }));
    assert.deepEqual(report.evals, [null]);
  });

  it("reads output that isn't a report as an error", async () => {
    const bad = path.join(dir, "bad.mjs");
    fs.writeFileSync(bad, "process.stdout.write('not json');");
    const report = await runBrowser([], { script: bad });
    assert.match(report.error, /unreadable browser report: not json/);
  });
});
