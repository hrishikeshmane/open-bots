// The channels journal (channels/journal.mjs): the host reads all of it every tick on the launcher's
// one thread, so it is kept small: lines the host has read go once it passes JOURNAL_MAX_BYTES; a
// line the host has not read never does (soak: the read cost 67 ms at the old 10 MB bound).
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { writeManaged } from "../src/control/fsguard.mjs";
import { HOST_FILE, JOURNAL_MAX_BYTES, openJournal, readJournal, surfaceFile } from "../src/channels/journal.mjs";

const roots = [];
after(() => roots.forEach((root) => fs.rmSync(root, { recursive: true, force: true })));
function channelsDir() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-journal-"));
  roots.push(root);
  const dir = path.join(root, "channels");
  fs.mkdirSync(dir, { mode: 0o700 });
  return dir;
}
const hostReads = (dir, surface, seq) => writeManaged(dir, [surfaceFile(HOST_FILE, surface)], `${JSON.stringify({ version: 1, cursors: { [surface]: seq } })}\n`, { mode: 0o600 });
const message = (index) => ({ key: `telegram:1:2:${index}`, eventId: `telegram:update:${index}`, source: "poll", kind: "owner", text: `message ${index} ${"word ".repeat(80)}`, receivedAt: new Date().toISOString() });

describe("the channels journal stays small enough for the host's every-tick read", () => {
  it("drops what the host has read once past the bound: 3,000 messages (about 1.4 MB) keep it under the bound and a line", () => {
    const dir = channelsDir();
    const journal = openJournal(dir, "telegram");
    const file = path.join(dir, "journal", "telegram.jsonl");
    let largest = 0;
    let longestLine = 0;
    for (let index = 1; index <= 3_000; index += 1) {
      const line = journal.append(message(index));
      longestLine = Math.max(longestLine, JSON.stringify(line).length + 1);
      // The host reads each one as it comes.
      hostReads(dir, "telegram", line.seq);
      largest = Math.max(largest, fs.statSync(file).size);
    }
    journal.close();
    // At most a megabyte (the host's read of it, about 7.5 ms), and never past the bound by more than a line.
    assert.ok(largest <= 1024 * 1024 && largest <= JOURNAL_MAX_BYTES + longestLine, `the journal reached ${largest} bytes (bound ${JOURNAL_MAX_BYTES})`);
    assert.equal(readJournal(dir, "telegram", { afterSeq: 2_999 }).length, 1, "the newest line is there");
  });

  it("never drops a line the host has not read, however far past the bound", () => {
    const dir = channelsDir();
    const journal = openJournal(dir, "telegram", { maxBytes: 8 * 1024 });
    hostReads(dir, "telegram", 10);
    for (let index = 1; index <= 200; index += 1) journal.append(message(index));
    journal.close();
    const left = readJournal(dir, "telegram");
    assert.deepEqual(left.map((line) => line.seq), Array.from({ length: 190 }, (_, index) => index + 11), "everything after the host's line 10 stays");
  });
});
