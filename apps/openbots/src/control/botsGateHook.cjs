// The Bots' gate (botsGate.mjs), a Claude Code hook on every prompt and every tool call of a Bot:
// `node hook.cjs <settings.json> <record> <state.json> <id>`. The call goes on only while the Bots' settings
// are there, hold the rules on the launcher's record, and are the ones this session started with. Anything else stops it:
// a throw, a state that can't be read, a check that takes too long. That the file holds is not enough: a
// session whose settings were taken away and put back may have let them go. So the settings carry a hook of
// their own (botsGate.mjs gateMarkCommand) that leaves a mark for each call, and only a session that
// holds them runs it: without this very call's mark, a stop. The mark names the version of the settings that
// session holds, and one that missed a later write is stopped too. It asks the launcher nothing, so it
// holds with the launcher down. Copied into the control dir: Node built-ins and rules.cjs beside it only.
"use strict";
const fs = require("node:fs");

/** The words of a stop start with this: the chat reads the stop by it (t3-adapter gateStop.ts). */
const MARK = "Your Bots' safety settings";
const SET_UP = "choose Set up in Settings › Models and usage › Claude";
const GONE = `${MARK} were missing, so this didn't start. OpenBots writes them again by itself, usually within a minute. Then try again; if it still doesn't start, ${SET_UP}.`;
const OLD = `${MARK} were changed or moved while this chat was open, so this didn't start. The chat takes them up again by itself, usually within a minute. Then try again; if it still doesn't start, ${SET_UP}.`;
const BROKEN = `${MARK} can't be used as they are, so this didn't start. To write them again, ${SET_UP}. Then try again.`;
/** An ensure writes the settings, then its record of them: a check between the two looks again for this long. */
const LOOK_AGAIN_MS = 1_500;
/**
 * The two hooks of a call start side by side, and a busy computer may start one late: its mark is waited for
 * this long. Once a session was found without (`lapsed`), only MARK_AGAIN_MS: it is about to be ended.
 */
const MARK_WAIT_MS = 22_000;
const MARK_AGAIN_MS = 2_000;
/** Settings that keep changing are waited for this long. */
const CHANGING_MS = 15_000;
const DEADLINE_MS = 45_000;
/** The call itself comes at once, or never. */
const INPUT_MS = 5_000;

const NO_ROOM = `${MARK} couldn't be checked, because OpenBots can't write in its own folder, so this didn't start. If the disk is full, make room, then try again.`;

const CHANGING = `${MARK} keep changing, so this didn't start. Something on this computer writes them again every few seconds. Once that is over, try again.`;

const started = Date.now();
let event = null;
/** This call's mark, once its input is read: one not needed is taken away all the same. */
let clear = () => {};
/** How long before this check its mark may have been left: this hook may be the late one (Node starts slower than `cat`). */
let freshMs;
function stop(reason) {
  try {
    clear();
  } catch {
    // swept later
  }
  try {
    // A prompt's stop as an answer: Claude Code then shows the reason alone, not this command.
    if (event === "UserPromptSubmit") {
      fs.writeSync(1, `${JSON.stringify({ decision: "block", reason })}\n`);
      process.exit(0);
    }
    fs.writeSync(2, `${reason}\n`);
  } catch {
    // stopped by the exit below all the same
  }
  process.exit(2);
}
process.on("uncaughtException", () => stop(BROKEN));
process.on("unhandledRejection", () => stop(BROKEN));
setTimeout(() => stop(BROKEN), DEADLINE_MS);
const unread = setTimeout(() => stop(BROKEN), INPUT_MS);

// Required here, not at the top: a rules file that is gone is a stop like any other.
const path = require("node:path");
const { epoch, fileVersion, heldSettings, inFolder, MARK_KEPT_MS, QUIET_MS, readSettings, recordedRules, takeMark, ticks } = require("./rules.cjs");
const [settingsFile, recordFile, stateFile, id] = process.argv.slice(2);
const gate = path.dirname(stateFile);
const begun = ticks();
const marksDir = path.join(gate, "marks");
let state = null;
/** The version of the settings that are there; null: they leave no marks (an older OpenBots, put back over this one, wrote them). */
let current = null;

/** Why the call may not go on, or null. */
function problem() {
  state = readSettings(stateFile).value; // a regular file only: nothing here may wait for ever
  if (state === undefined || state === null) return { reason: BROKEN, last: false };
  if (typeof id !== "string" || id === "" || state.id !== id) return { reason: GONE, last: true };
  const settings = readSettings(settingsFile);
  if (settings.missing) return { reason: GONE, last: true };
  if (!inFolder(state.folder, settingsFile)) return { reason: GONE, last: true };
  const held = heldSettings(settings.value, recordedRules(recordFile), state.next);
  if (held === null) return { reason: BROKEN, last: false };
  if (!held.cards) return { reason: OLD, last: false }; // the launcher's next look puts them right by itself
  current = held.version;
  return null;
}

/**
 * Whether this session ran on the settings that are there: the version in its mark is theirs, or one the
 * launcher replaced less than QUIET_MS before this call. Each counts from its own replacement, so a row of
 * writes keeps none alive. (A call that was under way as it was replaced goes on too; one replaced later
 * than now is none.)
 */
const holds = (version) => version !== "" && (version === current || (Array.isArray(state.was) ? state.was : []).some((old) => old?.version === version && old.at <= ticks() && begun - old.at < QUIET_MS));

let seen = null;
/**
 * How many ms are left until the settings have been still for QUIET_MS. Until then a session may run on what
 * was there before, and its mark can't tell: another hand's edit keeps the hook, version and all. (A session
 * that has lost sight of the file misses such an edit for longer, until the launcher's next look has put
 * its version into the settings: providerPickup.mjs.) None for the launcher's own
 * write over its own: the version says it. The clock is believed only while nobody set it since the
 * launcher last looked, and never a change in the future; else this check watches the file itself.
 */
function unquiet() {
  const { version, changed } = fileVersion(settingsFile);
  if (seen?.version !== version) seen = { version, at: ticks() };
  const watched = QUIET_MS - (ticks() - seen.at);
  if (version === state.file) return typeof state.touched === "number" && ticks() >= state.touched ? Math.min(watched, QUIET_MS - (ticks() - state.touched)) : state.touched === null ? 0 : watched;
  if (readSettings(path.join(gate, "quiet")).value === version) return 0;
  const age = Date.now() - changed;
  if (Math.abs(epoch() - state.epoch) < 1_000 && age >= 0) return Math.min(watched, QUIET_MS - age);
  if (watched <= 0) {
    try {
      fs.writeFileSync(path.join(gate, "quiet"), JSON.stringify(version), { mode: 0o600 });
    } catch {
      // the next call watches it too
    }
  }
  return watched;
}

let until = Date.now() + LOOK_AGAIN_MS;
function look(input) {
  const why = problem();
  if (why === null && current !== null) return marked(input, ticks());
  if (why === null) {
    clear();
    process.exit(0);
  }
  if (why.last || Date.now() >= until) stop(why.reason);
  setTimeout(look, 50, input);
}
const lapsed = () => {
  try {
    return fs.readFileSync(path.join(gate, "lapsed"), "utf8") === id;
  } catch {
    return false;
  }
};
/** The call's mark, then the rest. */
function marked(input, since) {
  const version = takeMark(marksDir, input, started, freshMs);
  if (version !== null) {
    until = Date.now() + LOOK_AGAIN_MS;
    return settled(version, input, ticks());
  }
  const waitMs = lapsed() ? MARK_AGAIN_MS : MARK_WAIT_MS;
  if (ticks() - since < waitMs) return void setTimeout(marked, 5, input, since);
  letGo(input);
}
/** On, once the settings are still, right, and the ones this session holds. */
function settled(version, input, since) {
  const why = problem();
  if (why?.last) stop(why.reason);
  if (why === null) {
    const left = unquiet();
    if (left <= 0 && holds(version)) process.exit(0);
    if (left > 0) {
      if (ticks() - since >= CHANGING_MS) stop(CHANGING);
      until = Date.now() + LOOK_AGAIN_MS;
      return void setTimeout(settled, Math.min(left, 50), version, input, since);
    }
  }
  // Between two of an ensure's writes: once more.
  if (Date.now() < until) return void setTimeout(settled, 50, version, input, since);
  if (why !== null) stop(why.reason);
  letGo(input);
}
/**
 * No mark, or an old one: either there was no room for it, or this session let its settings go or stopped
 * seeing them. Then the launcher's next look ends it (botsGate.mjs `lapsed`).
 */
function letGo(input) {
  const tried = path.join(marksDir, `room-${process.pid}`);
  try {
    fs.writeFileSync(tried, input, { mode: 0o600 });
    fs.unlinkSync(tried);
    fs.writeFileSync(path.join(gate, "lapsed"), id, { mode: 0o600 });
  } catch {
    stop(NO_ROOM);
  }
  stop(OLD);
}
const chunks = [];
process.stdin.on("data", (chunk) => chunks.push(chunk));
process.stdin.on("error", () => stop(BROKEN));
process.stdin.on("end", () => {
  clearTimeout(unread);
  const input = Buffer.concat(chunks);
  let call = null;
  try {
    call = JSON.parse(input.toString("utf8"));
    event = call.hook_event_name ?? null;
  } catch {
    // not said: stopped as a tool call is
  }
  // What makes a mark this call's. (An older Claude Code names no prompt_id: its session, its words and the
  // time then do, and a mark is used once.)
  if (typeof call?.session_id !== "string" || (event !== "UserPromptSubmit" && typeof call.tool_use_id !== "string")) stop(BROKEN);
  if (typeof call.tool_use_id === "string" || typeof call.prompt_id === "string") freshMs = MARK_KEPT_MS;
  clear = () => void takeMark(marksDir, input, started, freshMs);
  look(input);
});
