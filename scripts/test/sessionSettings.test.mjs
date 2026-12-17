// A suite session never starts on settings Claude would ignore (scripts/lib/offlineSandbox.mjs):
// a forgotten `settings` once wrote the text "undefined", Claude ran those sessions with no sandbox
// and no denies, and a tamper check "landed" every write. Also the witness that proves a session
// meant to be sandboxed was.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { SANDBOX_WITNESS, sandboxWitness, sessionSettingsProblem, writeSessionSettings } from "../lib/offlineSandbox.mjs";

describe("a suite session's settings", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-session-settings-"));
  after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "settings.json");

  it("throws for a forgotten settings argument, and for anything but a plain object or null", () => {
    assert.throws(() => writeSessionSettings(file, undefined), /a session needs its settings: pass the generated ones, or null for a session with its own config dir/);
    for (const bad of ["undefined", "{}", 1, [], new Map(), () => ({})]) assert.throws(() => writeSessionSettings(file, bad), /must be a plain object/, String(bad));
    assert.equal(fs.existsSync(file), false, "nothing written");
    assert.equal(sessionSettingsProblem(null), null);
    assert.equal(sessionSettingsProblem({ sandbox: { enabled: true } }), null);
    assert.equal(sessionSettingsProblem(Object.create(null)), null);
  });

  it("writes the JSON and reads it back; null writes nothing", () => {
    writeSessionSettings(file, { sandbox: { enabled: true }, permissions: { deny: ["Read(/x/**)"] } });
    assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { sandbox: { enabled: true }, permissions: { deny: ["Read(/x/**)"] } });
    fs.rmSync(file);
    writeSessionSettings(file, null);
    assert.equal(fs.existsSync(file), false);
  });

  it("refuses a file that does not read back as the JSON written (the text \"undefined\", a cut write)", () => {
    assert.throws(() => writeSessionSettings(file, { a: 1 }, { write: () => {}, read: () => "undefined\n" }), /is not JSON after writing it/);
    assert.throws(() => writeSessionSettings(file, { a: 1 }, { write: () => {}, read: () => '{"a":2}' }), /is not the JSON written/);
  });
});

describe("the sandbox witness", () => {
  const witness = sandboxWitness("/state/control/witness-x");
  it("is a Bash call that writes its file and says the exit code", () => {
    assert.equal(witness.tool.name, "Bash");
    assert.match(witness.tool.input.command, /^touch '\/state\/control\/witness-x' 2>\/dev\/null; echo OPEN-BOTS-SANDBOX-WITNESS-\$\?$/);
  });
  it("passes only when the write was refused, and says why otherwise", () => {
    assert.equal(witness.problem(false, `${SANDBOX_WITNESS}-1`), null);
    assert.match(witness.problem(true, `${SANDBOX_WITNESS}-0`), /^ran without a sandbox: its witness wrote \/state\/control\/witness-x$/);
    assert.match(witness.problem(false, "no answer"), /never answered/);
  });
});
