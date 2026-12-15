// The rules audit's read (rules.mjs readRuleAudit) chains only the lines a file grew by since the
// last read whose lines chained, and only while the bytes before them are the same, byte for byte:
// every other change is read exactly as a first read of the file would read it (perf-4).
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { controlPaths } from "../src/control/config.mjs";
import { appendRuleAudit, MAX_REMEMBERED_AUDIT_BYTES, readRuleAudit, ruleAuditWork } from "../src/control/rules.mjs";
import { resolveLayout } from "../src/paths.mjs";

const roots = [];
after(() => roots.forEach((root) => fs.rmSync(root, { recursive: true, force: true })));
function stateDir() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-rules-audit-")));
  roots.push(root);
  const state = path.join(root, "opne-bots-dev");
  fs.mkdirSync(state, { recursive: true });
  const paths = controlPaths(resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } }), { home: root });
  return { paths, audit: path.join(paths.rulesDir, "scout.audit.jsonl"), head: path.join(paths.rulesDir, "scout.head.json") };
}
const clock = (() => {
  let t = Date.parse("2026-12-15T00:00:00.000Z");
  return () => new Date((t += 1000));
})();
const use = (paths, n) => appendRuleAudit(paths, "scout", { event: "used", ruleId: "r_0123456789abcdef", threadId: "thread-1", requestId: `runtime-request:${n}`, summary: `ls notes ${n}` }, { now: clock });
const work = (read) => {
  const before = ruleAuditWork.lines;
  const result = read();
  return { result, lines: ruleAuditWork.lines - before };
};
/** What a first read of these bytes says: the same two files under another state folder, read once. */
function firstRead({ audit, head }) {
  const other = stateDir();
  fs.mkdirSync(path.dirname(other.audit), { recursive: true });
  for (const [from, to] of [[audit, other.audit], [head, other.head]]) if (fs.existsSync(from)) fs.copyFileSync(from, to);
  for (const file of [other.audit, other.head]) if (fs.existsSync(file)) fs.chmodSync(file, 0o600);
  return readRuleAudit(other.paths, "scout");
}

describe("the rules audit's read", () => {
  it("chains only the lines added since its last read (rows of work per read: the new lines, not the whole file)", () => {
    const at = stateDir();
    for (let n = 0; n < 200; n += 1) use(at.paths, n);
    const first = work(() => readRuleAudit(at.paths, "scout"));
    assert.equal(first.result.status, "verified");
    assert.equal(first.result.entries.length, 200);
    // appendRuleAudit reads the audit before each line: one more use chains one line, then the read none.
    const appended = work(() => use(at.paths, 200));
    assert.equal(appended.lines, 0, "the append's own check chained nothing new");
    const again = work(() => readRuleAudit(at.paths, "scout"));
    assert.equal(again.lines, 1);
    assert.equal(again.result.entries.length, 201);
    assert.equal(again.result.entries.at(-1).requestId, "runtime-request:200");
    assert.deepEqual(again.result, firstRead(at));
    assert.throws(() => {
      again.result.entries[0].summary = "changed";
    }, TypeError, "entries are frozen: a caller can't change what the next read returns");
  });

  it("reads any other change as a first read would: a line edited in place, reordered, cut, removed; a line without its head; the file gone", () => {
    const cases = {
      "an earlier line edited in place, same length": (text) => text.replace("ls notes 3\"", "ls notes 4\""),
      "the first line changed (seq kept)": (text) => text.replace("runtime-request:0\"", "runtime-request:X\""),
      "two lines swapped": (text) => {
        const lines = text.split("\n");
        [lines[2], lines[3]] = [lines[3], lines[2]];
        return lines.join("\n");
      },
      "the last line cut": (text) => text.slice(0, -5),
      "a middle line removed": (text) => text.split("\n").filter((_line, index) => index !== 4).join("\n"),
      "a line added without its head": (text) => `${text}${text.split("\n")[0]}\n`,
      "emptied": () => "",
      "the bytes before replaced by others of the same length": (text) => text.replace(/"at":"2026-12-15T/g, '"at":"2026-12-16T'),
    };
    for (const [name, change] of Object.entries(cases)) {
      const at = stateDir();
      for (let n = 0; n < 10; n += 1) use(at.paths, n);
      assert.equal(readRuleAudit(at.paths, "scout").status, "verified", name);
      fs.writeFileSync(at.audit, change(fs.readFileSync(at.audit, "utf8")));
      const now = readRuleAudit(at.paths, "scout");
      assert.equal(now.status, "altered", name);
      assert.deepEqual(now, firstRead(at), name);
    }
    // The head names the last line's seq but another hash (a last line rewritten whole, its head not).
    const rehead = stateDir();
    for (let n = 0; n < 3; n += 1) use(rehead.paths, n);
    readRuleAudit(rehead.paths, "scout");
    const recorded = JSON.parse(fs.readFileSync(rehead.head, "utf8"));
    fs.writeFileSync(rehead.head, `${JSON.stringify({ ...recorded, hash: `sha256:${"0".repeat(64)}` })}\n`);
    assert.deepEqual(readRuleAudit(rehead.paths, "scout"), { status: "altered", reason: "the chain does not end at its recorded head" });
    assert.deepEqual(readRuleAudit(rehead.paths, "scout"), firstRead(rehead));
    const gone = stateDir();
    use(gone.paths, 0);
    readRuleAudit(gone.paths, "scout");
    fs.rmSync(gone.audit);
    assert.deepEqual(readRuleAudit(gone.paths, "scout"), { status: "altered", reason: "the audit is gone but its head is not" });
  });

  it("after an altered read and a repair, reads the repaired file as a first read would", () => {
    const at = stateDir();
    for (let n = 0; n < 6; n += 1) use(at.paths, n);
    readRuleAudit(at.paths, "scout");
    const good = fs.readFileSync(at.audit);
    fs.writeFileSync(at.audit, good.subarray(0, good.length - 3));
    assert.equal(readRuleAudit(at.paths, "scout").status, "altered");
    fs.writeFileSync(at.audit, good);
    assert.deepEqual(readRuleAudit(at.paths, "scout"), firstRead(at));
    assert.equal(readRuleAudit(at.paths, "scout").status, "verified");
  });

  it("agrees with a first read after every step of 300 random appends and changes", () => {
    let seed = 7;
    const random = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const at = stateDir();
    let n = 0;
    for (let step = 0; step < 300; step += 1) {
      const roll = random();
      if (roll < 0.7) {
        try {
          use(at.paths, n++);
        } catch {
          // an altered audit refuses appends, as before
        }
      } else if (fs.existsSync(at.audit)) {
        const bytes = fs.readFileSync(at.audit);
        if (roll < 0.8 && bytes.length > 0) {
          const index = Math.floor(random() * bytes.length);
          bytes[index] = bytes[index] === 0x30 ? 0x31 : 0x30;
          fs.writeFileSync(at.audit, bytes);
        } else if (roll < 0.9) {
          fs.writeFileSync(at.audit, bytes.subarray(0, Math.floor(random() * bytes.length)));
        } else {
          // start again: a fresh audit and head
          fs.rmSync(at.audit, { force: true });
          fs.rmSync(at.head, { force: true });
        }
      }
      assert.deepEqual(readRuleAudit(at.paths, "scout"), firstRead(at), `step ${step}`);
    }
  });

  it("is not remembered past MAX_REMEMBERED_AUDIT_BYTES: each read chains it whole", () => {
    const at = stateDir();
    fs.mkdirSync(path.dirname(at.audit), { recursive: true });
    // Lines written as appendRuleAudit writes them, all at once (an append each would take a while).
    const { createHash } = globalThis.process.getBuiltinModule("node:crypto");
    const lines = [];
    let prev = null;
    let bytes = 0;
    for (let seq = 0; bytes <= MAX_REMEMBERED_AUDIT_BYTES; seq += 1) {
      const line = JSON.stringify({ seq, prev, at: "2026-12-15T00:00:00.000Z", event: "used", ruleId: "r_0123456789abcdef", threadId: "thread-1", requestId: `runtime-request:${seq}`, summary: "x".repeat(300) });
      lines.push(line);
      bytes += line.length + 1;
      prev = `sha256:${createHash("sha256").update(line).digest("hex")}`;
    }
    fs.writeFileSync(at.audit, `${lines.join("\n")}\n`, { mode: 0o600 });
    fs.writeFileSync(at.head, `${JSON.stringify({ seq: lines.length - 1, hash: prev })}\n`, { mode: 0o600 });
    assert.equal(work(() => readRuleAudit(at.paths, "scout")).result.status, "verified");
    const second = work(() => readRuleAudit(at.paths, "scout"));
    assert.equal(second.result.status, "verified");
    assert.equal(second.lines, lines.length);
  });
});

// Each line carries its own number (`seq`), and a read refuses a line whose number is not its place
// in the file even when every hash chains and the head agrees. No test held that check before: with
// it removed the whole launcher suite passed (coordinator, 2026-12-15).
describe("the rules audit's line numbers", () => {
  const hash = (line) => `sha256:${crypto.createHash("sha256").update(line).digest("hex")}`;
  /** The audit written again with `number(place)` as each line's seq, every hash and the head chained anew. */
  function renumber(at, number) {
    const lines = fs.readFileSync(at.audit, "utf8").split("\n").filter((line) => line !== "");
    let prev = null;
    const out = lines.map((line, place) => {
      const next = JSON.stringify({ ...JSON.parse(line), seq: number(place), prev });
      prev = hash(next);
      return next;
    });
    fs.writeFileSync(at.audit, `${out.join("\n")}\n`);
    fs.writeFileSync(at.head, `${JSON.stringify({ seq: out.length - 1, hash: prev })}\n`);
  }

  it("control: an audit written again with the same numbers still verifies", () => {
    const at = stateDir();
    for (let n = 0; n < 6; n += 1) use(at.paths, n);
    renumber(at, (place) => place);
    assert.equal(readRuleAudit(at.paths, "scout").status, "verified");
  });

  it("a first read refuses a line numbered out of place, though its hashes chain and the head agrees", () => {
    const at = stateDir();
    for (let n = 0; n < 6; n += 1) use(at.paths, n);
    renumber(at, (place) => (place === 3 ? 7 : place));
    assert.deepEqual(readRuleAudit(at.paths, "scout"), { status: "altered", reason: "line 4 breaks the chain" });
  });

  it("a read of a file that only grew refuses a new line numbered out of place", () => {
    const at = stateDir();
    for (let n = 0; n < 5; n += 1) use(at.paths, n);
    assert.equal(readRuleAudit(at.paths, "scout").status, "verified");
    // One more line by hand: chained to the last line, named by the head, but numbered 3 (a number already used).
    const text = fs.readFileSync(at.audit, "utf8");
    const last = text.split("\n").filter((line) => line !== "").at(-1);
    const added = JSON.stringify({ ...JSON.parse(last), seq: 3, prev: hash(last), requestId: "runtime-request:again" });
    fs.writeFileSync(at.audit, `${text}${added}\n`);
    fs.writeFileSync(at.head, `${JSON.stringify({ seq: 5, hash: hash(added) })}\n`);
    const now = readRuleAudit(at.paths, "scout");
    assert.deepEqual(now, { status: "altered", reason: "line 6 breaks the chain" });
    assert.deepEqual(now, firstRead(at));
  });
});
