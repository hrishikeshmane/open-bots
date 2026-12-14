// The launcher's writers of watched state mark what they wrote (control/changed.mjs), so a stream
// reads it again at once (launcherEvents.mjs). Two kinds of check: every public writer of that
// state marks a path that touches its topic, and no new raw write of those files appears in
// apps/openbots/src without being listed here (with why it needs no mark).
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { readChannelsConfig, removeChannelsEntry, removeSurfaceEntry, saveTelegramToken, writeChannelsConfig, writeChannelsJson } from "../src/channels/config.mjs";
import { startPairing } from "../src/channels/pairing.mjs";
import { writeOwner } from "../src/channels/principals.mjs";
import { armSession } from "../src/channels/session.mjs";
import { onChanged } from "../src/control/changed.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { loadHandoffsKit, writeHandoffSettings, writeLedger } from "../src/control/handoffs.mjs";
import { touches } from "../src/control/launcherEvents.mjs";
import { writeClock } from "../src/limits/clock.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { scratchDir } from "./scratch.mjs";

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src");

function machine() {
  const root = fs.realpathSync(scratchDir("openbots-changed-"));
  const state = path.join(root, "state");
  fs.mkdirSync(state, { recursive: true });
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
  return { root, paths: controlPaths(layout, { home: root }), cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

/** The marks `write()` makes, and whether one of them touches `topic`. */
async function marksOf(write, topic) {
  const marks = [];
  const off = onChanged((segments) => marks.push(segments));
  try {
    const steps = await write();
    // [set up, then the write under test]: only the second one's marks count.
    if (Array.isArray(steps)) {
      await steps[0]();
      marks.length = 0;
      await steps[1]();
    }
  } finally {
    off();
  }
  return { marks, touched: marks.some((segments) => touches(segments, topic)) };
}

describe("every writer of a watched topic's state marks it", () => {
  const OWNER = { surface: "telegram", kind: "owner", teamId: "T1", userId: "U1", convId: "D1", pairedAt: "2026-12-14T09:00:00.000Z" };
  const writers = [
    ["/v1/channels", "writeChannelsJson", (m) => writeChannelsJson(m.paths, ["chats.json"], {})],
    ["/v1/channels", "writeChannelsConfig", async (m) => writeChannelsConfig(m.paths, await readChannelsConfig(m.paths))],
    ["/v1/channels", "saveTelegramToken", (m) => saveTelegramToken(m.paths, { botToken: "123456:abcdefghijklmnopqrstuvwxyzABCDEFGHI", botId: "123456", username: "a_bot", name: "A" })],
    ["/v1/channels", "removeChannelsEntry", (m) => [() => writeChannelsJson(m.paths, ["words.json"], {}), () => removeChannelsEntry(m.paths, ["words.json"])]],
    ["/v1/channels", "removeSurfaceEntry (the last surface in the file)", (m) => [() => writeChannelsJson(m.paths, ["session.json"], { telegram: {} }), () => removeSurfaceEntry(m.paths, "session.json", "telegram")]],
    ["/v1/channels", "armSession", (m) => armSession(m.paths, "telegram", OWNER)],
    ["/v1/channels", "startPairing", (m) => startPairing(m.paths, "telegram")],
    ["/v1/channels", "writeOwner", (m) => writeOwner(m.paths, "telegram", OWNER)],
    ["/v1/channels/telegram/messages?bot=ana", "writeChannelsJson (words)", (m) => writeChannelsJson(m.paths, ["words.json"], {})],
    ["/v1/handoffs?open=1", "writeChannelsJson (chats: a handoff's channel chats)", (m) => writeChannelsJson(m.paths, ["chats.json"], {})],
    ["/v1/handoffs/settings", "writeHandoffSettings", (m) => writeHandoffSettings(m.paths, { settings: {}, enabledAt: null })],
    ["/v1/handoffs?bot=ana", "writeLedger", async (m) => {
      const kit = await loadHandoffsKit();
      writeLedger(m.paths, [], { problemOf: kit.handoffRecordProblem, openStates: kit.OPEN_HANDOFF_STATES });
    }],
    ["/v1/routines/clock", "writeClock", (m) => writeClock(m.paths, { version: 1, timeZone: null, routines: {} })],
  ];
  for (const [topic, name, write] of writers) {
    it(`${name} marks ${topic}`, async () => {
      const m = machine();
      try {
        const { marks, touched } = await marksOf(() => write(m), topic);
        assert.ok(touched, `${name} marked ${JSON.stringify(marks)}`);
      } finally {
        m.cleanup();
      }
    });
  }
});

/**
 * Every raw write (writeManaged, removeManaged, fs writes) in the modules that own watched state,
 * by file: how many there are and why each needs no mark of its own. A new one fails here until it
 * marks or is listed.
 */
const RAW_WRITE = /\b(writeManaged|removeManaged|fs\.(writeFileSync|renameSync|rmSync|appendFileSync|unlinkSync))\(/g;
const OWNERS = {
  // writeChannelsJson and removeChannelsEntry mark; the three secrets writes are each followed by writeChannelsConfig (which marks) or are the link key, which no answer shows.
  "channels/config.mjs": 5,
  // Files GET /v1/channels does not read: the gateway child's status, sent and fault files, its incoming files, the journal, seen keys and cursors, the audit log, staged bytes.
  "channels/gateway.mjs": 4,
  "channels/telegramGateway.mjs": 5,
  "channels/journal.mjs": 6,
  "channels/audit.mjs": 1,
  "channels/host.mjs": 1,
  // The ledger and the settings: both writers mark.
  "control/handoffs.mjs": 2,
  // room.json, state.json and a room's removal mark; .install-id is in no answer.
  "control/roomStore.mjs": 4,
  // A seat's own folder (the Bot's files there), not the rooms list.
  "control/roomSeats.mjs": 2,
  // clock.json: writeClock marks.
  "limits/clock.mjs": 1,
  // The limits config and ledger: written by a PUT route or by the worker's cycle, which marks every Bot's limits at its end; the worker's lock file twice.
  "limits/store.mjs": 4,
  // The fallback ledger: no watched answer reads it.
  "limits/fallbackLedger.mjs": 2,
};
const STATE_DIRS = /channelsDir|channelsDirOf|handoffsDir|roomsDir|LIMITS_DIR/;

function sources(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? sources(path.join(dir, entry.name)) : entry.name.endsWith(".mjs") ? [path.join(dir, entry.name)] : []));
}

describe("no writer of a watched topic's state goes unmarked", () => {
  it("lists every raw write in the modules that own that state", () => {
    for (const [file, count] of Object.entries(OWNERS)) {
      const text = fs.readFileSync(path.join(SRC, file), "utf8");
      assert.equal(text.match(RAW_WRITE)?.length ?? 0, count, `${file}: a raw write was added or removed; make it mark (control/changed.mjs) or list why it needs none`);
    }
  });

  it("no other module writes into the channels, handoffs, rooms or limits folders", () => {
    for (const file of sources(SRC)) {
      const relative = path.relative(SRC, file);
      if (relative in OWNERS) continue;
      const hits = fs.readFileSync(file, "utf8").split("\n").filter((line) => RAW_WRITE.test(line) && STATE_DIRS.test(line));
      RAW_WRITE.lastIndex = 0;
      assert.deepEqual(hits, [], `${relative} writes watched state directly`);
    }
  });
});
