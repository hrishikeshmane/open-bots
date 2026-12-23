// scripts/qa/e2e-artifacts.mjs: what the nightly e2e workflow uploads carries no pairing secret or token.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";

import { collect, leftovers, scrub } from "../qa/e2e-artifacts.mjs";

const LINK = "http://127.0.0.1:5101/pair?host=http%3A%2F%2F127.0.0.1%3A5100#token=PAIRCODE1234&controlTicket=ticket-abcdef123456";

test("a pairing link keeps its address and loses its code and ticket", () => {
  const out = scrub(`goto ${LINK} failed`);
  assert.equal(out, "goto http://127.0.0.1:5101/pair?host=http%3A%2F%2F127.0.0.1%3A5100#token=…&controlTicket=… failed");
  assert.deepEqual(leftovers(out), []);
  assert.ok(leftovers(LINK).includes("pairing link"));
});

test("the typed pairing code `openbots pair` prints is masked, and one left is found", () => {
  const printed = "pairing code (one-time, valid 5 minutes): Kd8sP2xQ9vLm\nfor another device only (its Connect page, through remote access), the pairing code: Kd8sP2xQ9vLm (one-time, valid 5 minutes)";
  const out = scrub(printed);
  assert.ok(!out.includes("Kd8sP2xQ9vLm"));
  assert.equal(out, "pairing code (one-time, valid 5 minutes): …\nfor another device only (its Connect page, through remote access), the pairing code: … (one-time, valid 5 minutes)");
  assert.deepEqual(leftovers(out), []);
  assert.ok(leftovers(printed).includes("pairing link"));
});

test("a bearer header is masked, and one left unmasked is found", () => {
  const raw = 'curl -H "authorization: Bearer abcdefghijklmnop0123"';
  assert.ok(!scrub(raw).includes("abcdefghijklmnop0123"));
  assert.ok(leftovers(raw).includes("bearer"));
  assert.deepEqual(leftovers(scrub(raw)), []);
});

test("collects results and only the failing scripts' logs and shots, masked", (t) => {
  const from = fs.mkdtempSync(path.join(os.tmpdir(), "e2e-art-from-"));
  const to = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "e2e-art-to-")), "up");
  // Both scratch folders go (every run used to leave two in the temp dir).
  t.after(() => {
    fs.rmSync(from, { recursive: true, force: true });
    fs.rmSync(path.dirname(to), { recursive: true, force: true });
  });
  fs.writeFileSync(path.join(from, "results.json"), JSON.stringify([{ script: "a-e2e.ts", status: "fail" }, { script: "b-e2e.ts", status: "pass" }, { script: "c-e2e.mjs", status: "timeout" }]));
  fs.writeFileSync(path.join(from, "results.md"), "| a-e2e.ts | fail |\n");
  fs.writeFileSync(path.join(from, "a-e2e.log"), `opened ${LINK}\n`);
  fs.writeFileSync(path.join(from, "a-e2e.web.log"), "vite up\n");
  fs.mkdirSync(path.join(from, "a-e2e"));
  fs.writeFileSync(path.join(from, "a-e2e", "shot.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  fs.writeFileSync(path.join(from, "b-e2e.log"), "all good\n");
  fs.writeFileSync(path.join(from, "c-e2e.log"), "timed out\n");
  assert.deepEqual(collect(from, to), []);
  assert.deepEqual(fs.readdirSync(to).sort(), ["a-e2e", "a-e2e.log", "a-e2e.web.log", "c-e2e.log", "results.json", "results.md"]);
  assert.ok(!fs.readFileSync(path.join(to, "a-e2e.log"), "utf8").includes("PAIRCODE1234"));
  assert.deepEqual(fs.readFileSync(path.join(to, "a-e2e", "shot.png")), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
});
