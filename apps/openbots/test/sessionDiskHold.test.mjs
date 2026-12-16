// A full disk under the server's data: the launcher's one server session backs off (doubling, with
// jitter, capped), says so once, and tries again at once when room comes back (PR #119).
// No disk is filled: the mint, the clock, the random draw and the free-space probe
// are injected.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";

import { LOW_DISK_BYTES } from "../src/diskSpace.mjs";
import { cachedSession, DISK_HOLD_FIRST_MS, DISK_HOLD_MAX_MS, mintWithT3Cli, mintWithT3CliAsync } from "../src/limits/t3.mjs";
import { watchFailureMatters } from "../src/serverGuard.mjs";

const MB = 1024 * 1024;
const fullDisk = () => Object.assign(new Error("the server's `auth session issue` failed: its disk is full"), { code: "disk_full" });

/** A session whose mint fails on a full disk until `disk.full` is false; every try is counted with its time. */
function rig({ random = () => 0.5, free = 150 * 1024 } = {}) {
  let nowMs = Date.parse("2026-12-14T10:00:00Z");
  const disk = { full: true, free };
  const tries = [];
  const lines = [];
  const session = cachedSession({
    mint: () => {
      tries.push(nowMs);
      if (disk.full) throw fullDisk();
      return { token: `t${tries.length}`, sessionId: `s${tries.length}`, expiresAt: new Date(nowMs + 86_400_000).toISOString() };
    },
    now: () => nowMs,
    log: (line) => lines.push(line),
    random,
    room: () => disk.free,
  });
  const advance = (ms) => (nowMs += ms);
  /** What every worker does: ask for the token every `stepMs` for `forMs`, swallowing the failure. */
  const hammer = async (forMs, stepMs = 100) => {
    const errors = [];
    for (let at = 0; at < forMs; at += stepMs) {
      try {
        await session.token();
      } catch (error) {
        errors.push(error);
      }
      advance(stepMs);
    }
    return errors;
  };
  return { session, disk, tries, lines, advance, hammer, start: nowMs };
}

describe("the launcher's server session on a full disk", () => {
  it("backs off, doubling up to a cap, instead of trying at every worker's call", async () => {
    const { tries, hammer, start } = rig({ random: () => 1 });
    const errors = await hammer(30 * 60_000);
    assert.ok(errors.length > 10_000 && errors.every((error) => error.code === "disk_full"), "every call fails with the disk-full error");
    // Before: a try per call (18,000 in 30 minutes). Now: 2, 4, 8, … s, then every 5 minutes.
    assert.ok(tries.length <= 14, `${tries.length} tries in 30 minutes`);
    const gaps = tries.slice(1).map((at, index) => at - tries[index]);
    assert.ok(gaps[0] >= DISK_HOLD_FIRST_MS, `first wait ${gaps[0]} ms`);
    for (let index = 1; index < gaps.length; index += 1) assert.ok(gaps[index] >= gaps[index - 1], `waits grow: ${gaps.join(", ")}`);
    assert.ok(Math.max(...gaps) <= DISK_HOLD_MAX_MS + 100, `capped at ${DISK_HOLD_MAX_MS} ms: ${gaps.join(", ")}`);
    assert.ok(gaps.at(-1) >= DISK_HOLD_MAX_MS - 100, `reaches the cap: ${gaps.join(", ")}`);
    assert.ok(tries[0] === start, "the first call tries at once");
  });

  it("spreads its tries with jitter: between half and the whole wait", async () => {
    const low = rig({ random: () => 0 });
    const high = rig({ random: () => 0.999 });
    await low.hammer(10 * 60_000);
    await high.hammer(10 * 60_000);
    const gapsOf = (tries) => tries.slice(1).map((at, index) => at - tries[index]);
    const [lowGaps, highGaps] = [gapsOf(low.tries), gapsOf(high.tries)];
    assert.notDeepEqual(lowGaps, highGaps, "the draw moves the waits");
    assert.ok(lowGaps[0] >= DISK_HOLD_FIRST_MS / 2 && lowGaps[0] < DISK_HOLD_FIRST_MS, `low draw: ${lowGaps[0]} ms`);
    assert.ok(highGaps[0] >= DISK_HOLD_FIRST_MS * 0.95, `high draw: ${highGaps[0]} ms`);
    assert.ok(Math.max(...lowGaps) >= DISK_HOLD_MAX_MS / 2 - 100 && Math.max(...highGaps) <= DISK_HOLD_MAX_MS + 100);
  });

  it("says the disk is full once, in words, not once per try", async () => {
    const { lines, hammer, tries } = rig();
    await hammer(20 * 60_000);
    assert.ok(tries.length > 3, "it did try again");
    assert.equal(lines.length, 1, lines.join("\n"));
    assert.match(lines[0], /disk .*is full .*under 1 MB left.*at once when there is room/);
  });

  it("tries again at once when room comes back, mid-wait, and says it once", async () => {
    const { session, disk, tries, lines, hammer, advance } = rig();
    await hammer(20 * 60_000);
    const before = tries.length;
    // Deep in a five-minute wait: a person frees space.
    advance(1_000);
    await assert.rejects(session.token(), { code: "disk_full" });
    assert.equal(tries.length, before, "still waiting while the disk is full");
    disk.full = false;
    disk.free = 2 * 1024 * MB;
    assert.equal(await session.token(), `t${before + 1}`, "the next call mints at once");
    assert.equal(tries.length, before + 1);
    assert.equal(lines.length, 2, lines.join("\n"));
    assert.match(lines[1], /room again/);
    assert.equal(await session.token(), `t${before + 1}`, "then it is cached as before");
  });

  it("a little room that a log line could take is not room back (no try per call at 70 MB free)", async () => {
    const { disk, tries, hammer } = rig({ free: LOW_DISK_BYTES + 6 * MB });
    await hammer(60_000);
    const first = tries.length;
    disk.free = LOW_DISK_BYTES + 10 * MB;
    await hammer(60_000);
    assert.ok(tries.length - first <= 2, `${tries.length - first} tries after 4 MB came back`);
  });

  it("room under the low-disk line is not room back, even when it grew (0 to 20 MB free)", async () => {
    const { session, disk, tries, hammer } = rig({ free: 0 });
    await hammer(60_000); // mid-wait now: the next try is due at about 94 s
    const first = tries.length;
    disk.free = 20 * MB;
    await assert.rejects(session.token(), { code: "disk_full" });
    assert.equal(tries.length, first, "no try at 20 MB free");
    disk.free = LOW_DISK_BYTES + 20 * MB;
    await assert.rejects(session.token(), { code: "disk_full" });
    assert.equal(tries.length, first + 1, "a try at once above the line");
  });

  it("when room comes back but the mint still fails, it waits again (and still says it once)", async () => {
    const { disk, tries, lines, hammer } = rig();
    await hammer(10 * 60_000);
    disk.free = 2 * 1024 * MB; // room, yet the server still says full (a quota, say)
    const before = tries.length;
    await hammer(10 * 60_000);
    assert.ok(tries.length - before <= 6, `${tries.length - before} tries in 10 minutes with room the server doesn't take`);
    assert.equal(lines.length, 1, lines.join("\n"));
  });

  it("any other failure is not held: each call tries, as before", async () => {
    let tries = 0;
    const session = cachedSession({ mint: () => { tries += 1; throw new Error("the server's `auth session issue` failed: connection refused"); }, random: () => 0.5, room: () => 0 });
    for (let index = 0; index < 5; index += 1) await assert.rejects(session.token(), /connection refused/);
    assert.equal(tries, 5);
  });

  it("a worker's shell watch does not log the held disk-full failure again (the session said it)", async () => {
    for (const failures of [1, 2, 10, 100]) assert.equal(watchFailureMatters(fullDisk(), failures), false);
    assert.equal(watchFailureMatters(new Error("the server's `auth session issue` failed: its disk is full"), 1), true, "only the session's own error, by its code");
  });

  it("the server's CLI failing on a full disk is a disk_full error", async () => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-hold-")));
    try {
      const cli = path.join(dir, "t3");
      fs.writeFileSync(cli, "#!/bin/sh\necho \"cause: [Error: ENOSPC: no space left on device, write] {\" >&2\necho '}' >&2\nexit 1\n", { mode: 0o700 });
      assert.throws(() => mintWithT3Cli({ command: cli, t3Home: dir })(), (error) => error.code === "disk_full" && /its disk is full/.test(error.message));
      await assert.rejects(mintWithT3CliAsync({ command: cli, t3Home: dir })(), (error) => error.code === "disk_full" && /its disk is full/.test(error.message));
      fs.writeFileSync(cli, "#!/bin/sh\necho 'Error: not this'\nexit 1\n", { mode: 0o700 });
      assert.throws(() => mintWithT3Cli({ command: cli, t3Home: dir })(), (error) => error.code === undefined && /not this/.test(error.message));
      await assert.rejects(mintWithT3CliAsync({ command: cli, t3Home: dir })(), (error) => error.code === undefined && /not this/.test(error.message));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
