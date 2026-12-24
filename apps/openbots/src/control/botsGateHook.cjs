// The Bots' gate (botsGate.mjs), a Claude Code hook on every prompt and every tool call of a Bot:
// `node hook.cjs <settings.json> <record> <state.json> <id>`. The call goes on only while the Bots' settings
// are there, hold the rules on the launcher's record, and are the ones this session started with. Anything else stops it:
// a throw, a state that can't be read, a check that takes too long. It asks the launcher nothing, so it
// holds with the launcher down. Copied into the control dir: Node built-ins and rules.cjs beside it only.
"use strict";
const fs = require("node:fs");

/** The words of a stop start with this: the chat reads the stop by it (t3-adapter gateStop.ts). */
const MARK = "Your Bots' safety settings";
const SET_UP = "choose Set up in Settings › Models and usage › Claude";
const GONE = `${MARK} were missing, so this didn't start. OpenBots writes them again by itself, usually within a minute. Then try again; if it still doesn't start, ${SET_UP}.`;
const BROKEN = `${MARK} can't be used as they are, so this didn't start. To write them again, ${SET_UP}. Then try again.`;
/** An ensure writes the settings, then its record of them: a check between the two looks again for this long. */
const LOOK_AGAIN_MS = 1_500;
const DEADLINE_MS = 5_000;

let event = null;
function stop(reason) {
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

// Required here, not at the top: a rules file that is gone is a stop like any other.
const { inFolder, readSettings, recordedRules, settingsHold } = require("./rules.cjs");
const [settingsFile, recordFile, stateFile, id] = process.argv.slice(2);

/** Why the call may not go on, or null. */
function problem() {
  const state = readSettings(stateFile).value; // a regular file only: nothing here may wait for ever
  if (state === undefined || state === null) return { reason: BROKEN, last: false };
  if (typeof id !== "string" || id === "" || state.id !== id) return { reason: GONE, last: true };
  const settings = readSettings(settingsFile);
  if (settings.missing) return { reason: GONE, last: true };
  if (!inFolder(state.folder, settingsFile)) return { reason: GONE, last: true };
  const must = recordedRules(recordFile);
  return must !== null && settingsHold(settings.value, must) ? null : { reason: BROKEN, last: false };
}

const until = Date.now() + LOOK_AGAIN_MS;
function look() {
  const why = problem();
  if (why === null) process.exit(0);
  if (why.last || Date.now() >= until) stop(why.reason);
  setTimeout(look, 50);
}
const chunks = [];
process.stdin.on("data", (chunk) => chunks.push(chunk));
process.stdin.on("error", look);
process.stdin.on("end", () => {
  try {
    event = JSON.parse(Buffer.concat(chunks).toString("utf8")).hook_event_name ?? null;
  } catch {
    // not said: stopped as a tool call is
  }
  look();
});
