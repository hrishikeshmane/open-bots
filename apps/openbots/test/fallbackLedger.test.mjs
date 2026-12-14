import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";

import { controlPaths } from "../src/control/config.mjs";
import {
  EMPTY_FALLBACK_LEDGER,
  FALLBACK_LEDGER_FILE,
  FallbackLedgerError,
  fallbackSwitchesOf,
  KEEP_SWITCHES_MS,
  markFallbackBack,
  MAX_SWITCHES,
  parseFallbackSwitch,
  pruneSwitches,
  readFallbackLedger,
  recordFallbackSwitch,
} from "../src/limits/fallbackLedger.mjs";
import { LIMITS_DIR } from "../src/limits/store.mjs";
import { resolveLayout } from "../src/paths.mjs";

function tempState() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-fallback-")));
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(root, "state") } });
  fs.mkdirSync(layout.root, { recursive: true });
  return { paths: controlPaths(layout, { home: root }), cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

const NOW = 1_800_000_000_000;
const entry = (extra = {}) => ({
  botId: "scout",
  threadId: "thread-1",
  messageId: "msg-1",
  retryMessageId: "fallback:msg-1",
  retryCommandId: "fallback-command:msg-1",
  from: { instanceId: "claude-bots", model: "claude-sonnet-5-5" },
  to: { instanceId: "codex-bots", model: "gpt-5.5" },
  reason: "usage-limit",
  cause: "usage-limit",
  at: NOW,
  until: null,
  backAt: null,
  ...extra,
});

describe("fallback ledger", () => {
  it("is empty when there is no file, and keeps what it records, 0600", () => {
    const { paths, cleanup } = tempState();
    try {
      assert.deepEqual(readFallbackLedger(paths), EMPTY_FALLBACK_LEDGER);
      recordFallbackSwitch(paths, entry(), { now: NOW });
      recordFallbackSwitch(paths, entry({ botId: "other", messageId: "msg-2", retryMessageId: "fallback:msg-2", retryCommandId: "fallback-command:msg-2", at: NOW + 1, until: NOW + 60_000 }), { now: NOW + 1 });
      const ledger = readFallbackLedger(paths);
      assert.equal(ledger.switches.length, 2);
      assert.deepEqual(fallbackSwitchesOf(ledger, "scout"), [entry()]);
      const file = path.join(paths.controlDir, LIMITS_DIR, FALLBACK_LEDGER_FILE);
      assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    } finally {
      cleanup();
    }
  });

  it("refuses a second switch for the same message in the same chat (a restart looks again)", () => {
    const { paths, cleanup } = tempState();
    try {
      recordFallbackSwitch(paths, entry(), { now: NOW });
      assert.throws(() => recordFallbackSwitch(paths, entry({ at: NOW + 5 }), { now: NOW + 5 }), /already switched once/);
      // The same message id in another chat is another message.
      recordFallbackSwitch(paths, entry({ threadId: "thread-2" }), { now: NOW + 6 });
      assert.equal(readFallbackLedger(paths).switches.length, 2);
    } finally {
      cleanup();
    }
  });

  it("never replaces a damaged file, and says the switch is off until it is fixed", () => {
    const { paths, cleanup } = tempState();
    try {
      recordFallbackSwitch(paths, entry(), { now: NOW });
      const file = path.join(paths.controlDir, LIMITS_DIR, FALLBACK_LEDGER_FILE);
      for (const body of ["{not json", JSON.stringify({ version: 2, switches: [] }), JSON.stringify({ version: 1, switches: [entry(), { botId: "x" }] })]) {
        fs.writeFileSync(file, body);
        assert.throws(() => readFallbackLedger(paths), FallbackLedgerError);
        assert.throws(() => recordFallbackSwitch(paths, entry({ messageId: "msg-9", retryMessageId: "fallback:msg-9", retryCommandId: "fallback-command:msg-9" }), { now: NOW }), FallbackLedgerError);
        assert.equal(fs.readFileSync(file, "utf8"), body, "left as it was");
      }
    } finally {
      cleanup();
    }
  });

  it("refuses to read through a symlink", () => {
    const { paths, cleanup } = tempState();
    try {
      recordFallbackSwitch(paths, entry(), { now: NOW });
      const file = path.join(paths.controlDir, LIMITS_DIR, FALLBACK_LEDGER_FILE);
      const elsewhere = path.join(paths.root, "elsewhere.json");
      fs.renameSync(file, elsewhere);
      fs.symlinkSync(elsewhere, file);
      assert.throws(() => readFallbackLedger(paths), FallbackLedgerError);
    } finally {
      cleanup();
    }
  });

  it("validates every field of a record", () => {
    assert.deepEqual(parseFallbackSwitch(entry()), entry());
    for (const bad of [
      { botId: "" },
      { threadId: "a b" },
      { messageId: "x".repeat(201) },
      { from: { instanceId: "c" } },
      { to: null },
      { reason: "retry" },
      { cause: "retry" },
      { at: -1 },
      { at: 1.5 },
      { until: "soon" },
      { backAt: "later" },
      { retryCommandId: "" },
      { from: { instanceId: "c", model: "m", options: [{ id: "bad id", value: "x" }] } },
    ]) {
      assert.equal(parseFallbackSwitch(entry(bad)), null, JSON.stringify(bad));
    }
    // Effort options are kept (going back restores them); unknown keys are not.
    const withEffort = { instanceId: "claude-bots", model: "claude-sonnet-5-5", options: [{ id: "effort", value: "medium" }] };
    assert.deepEqual(parseFallbackSwitch(entry({ from: withEffort, extra: 1 })), entry({ from: withEffort }));
    assert.throws(() => recordFallbackSwitch({ controlDir: "/nonexistent" }, { botId: "x" }), TypeError);
  });

  it("marks a switch over once", () => {
    const { paths, cleanup } = tempState();
    try {
      recordFallbackSwitch(paths, entry(), { now: NOW });
      assert.equal(markFallbackBack(paths, "thread-1", "msg-1", { now: NOW + 10 }).switches[0].backAt, NOW + 10);
      assert.equal(markFallbackBack(paths, "thread-1", "msg-1", { now: NOW + 20 }).switches[0].backAt, NOW + 10);
      assert.equal(readFallbackLedger(paths).switches[0].backAt, NOW + 10);
      assert.deepEqual(markFallbackBack(paths, "thread-9", "msg-1", { now: NOW + 30 }).switches.map((e) => e.backAt), [NOW + 10]);
    } finally {
      cleanup();
    }
  });

  it("keeps a week, at most MAX_SWITCHES, newest kept", () => {
    const old = entry({ messageId: "old", at: NOW - KEEP_SWITCHES_MS });
    const kept = entry({ messageId: "kept", at: NOW - KEEP_SWITCHES_MS + 1 });
    assert.deepEqual(pruneSwitches([kept, old], NOW).map((e) => e.messageId), ["kept"]);
    const many = Array.from({ length: MAX_SWITCHES + 3 }, (_, index) => entry({ messageId: `m${index}`, at: NOW - index }));
    const pruned = pruneSwitches(many, NOW);
    assert.equal(pruned.length, MAX_SWITCHES);
    assert.equal(pruned.at(-1).messageId, "m0");
    assert.equal(pruned[0].messageId, `m${MAX_SWITCHES - 1}`);
  });
});
