// What the CLI makes of a launcher API that doesn't answer. One thread answers everything there, so
// an answer can be late, and at a start it listens only once the Bots' settings are written. While
// this install's own supervisor runs, that is "busy" or "still starting", waited for and said so:
// never "start OpenBots". Asking sends nothing secret (control/challenge.mjs), and who holds the
// port is read from the system, so another program on it is never waited for.
import * as fs from "node:fs";
import * as path from "node:path";

import { challengeControl } from "./control/challenge.mjs";
import { checkListener } from "./listener.mjs";
import { ourLivePid, readPidFile } from "./pidFile.mjs";

/** How long a command waits for this install's own launcher once it is known to be running. */
export const BUSY_WAIT_MS = 60_000;
const LOOK_EVERY_MS = 500;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * What this install's supervisor says about the launcher API on `port`: `busy` (it holds the port),
 * `starting` (it runs, nobody listens there and it hasn't said how its API's start went), `failed`
 * (it said it couldn't start it), `taken` (another program holds the port), `silent` (it runs; more
 * can't be told, or `port` isn't the one it was started with: a dev sidecar), or null: none runs.
 */
export function launcherState(layout, port, { check = checkListener } = {}) {
  const marker = path.join(layout.runDir, "supervisor.json");
  const pid = ourLivePid(readPidFile(path.join(layout.runDir, "supervisor.pid")), marker);
  if (pid === null) return null;
  const read = (file) => {
    try {
      return JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      return null;
    }
  };
  if (read(marker)?.control?.port !== port) return "silent";
  const listener = check(port, { pids: [pid] });
  if (listener.supported && listener.ok) return "busy";
  if (listener.supported && listener.listening) return "taken";
  const said = read(path.join(layout.runDir, "state.json"));
  const control = said?.supervisorPid === pid ? said.listeners?.control : undefined;
  if (control?.ok === false) return "failed";
  return listener.supported && listener.listening === false && control === undefined ? "starting" : "silent";
}

/** Whether `state` is worth waiting for. */
export const comesBack = (state) => state === "busy" || state === "starting";

/** What a command says once, as it begins to wait. */
export const waitingWords = (state) => (state === "starting" ? "OpenBots is still starting (it writes your Bots' settings first); waiting for it …" : "OpenBots is running but busy; waiting for it to answer …");

/** `[what happened, status word]` for a launcher API that gave no answer; `state`: launcherState's. */
export function silentWords(state, url) {
  if (state === "busy") return [`OpenBots is running but busy: its launcher API at ${url} still doesn't answer. Try again in a minute`, "TIMEOUT"];
  if (state === "starting") return ["OpenBots is still starting (it writes your Bots' settings first). Try again in a minute", "TIMEOUT"];
  if (state === "failed") return [`OpenBots is running, but its launcher API couldn't start at ${url}`, "SERVER_UNHEALTHY"];
  if (state === "taken") return [`another program holds ${url}, where this install's launcher API belongs; nothing was sent to it`, "NOT_THIS_INSTALL"];
  if (state === "silent") return [`OpenBots is running, but its launcher API at ${url} doesn't answer`, "SERVER_UNHEALTHY"];
  return [`no launcher API answers at ${url}; start this install first (\`openbots start\`)`, "SERVER_NOT_RUNNING"];
}

/**
 * challengeControl's answer, waited for while `look()` (launcherState) says the launcher comes back:
 * up to `waitMs` then, else `attempts` tries. `onWait(state)` once, as the wait begins. Its
 * `{ answer: "none" }` carries the last `state`.
 */
export async function proveLauncher(port, token, { look, attempts = 10, waitMs = BUSY_WAIT_MS, onWait = () => {}, challenge = challengeControl }) {
  const deadline = Date.now() + waitMs;
  let waiting = false;
  for (let tried = 1; ; tried += 1) {
    const proof = await challenge(port, token, { attempts: 1 });
    if (proof.answer !== "none") return proof;
    const state = look();
    if (comesBack(state) ? Date.now() >= deadline : tried >= attempts) return { ...proof, state };
    if (comesBack(state) && !waiting) {
      waiting = true;
      onWait(state);
    }
    await sleep(LOOK_EVERY_MS);
  }
}

/**
 * A signal for one request to the launcher: aborted after `afterMs`, or, while `look()` says it comes
 * back, only after `waitMs` (`onWait(state)` once at `afterMs`). `clear()` when the request is over.
 */
export function busySignal({ look, afterMs, waitMs = BUSY_WAIT_MS, onWait = () => {} }) {
  const controller = new AbortController();
  const began = Date.now();
  let timer;
  let waiting = false;
  const tick = () => {
    const state = look();
    if (!comesBack(state) || Date.now() - began >= waitMs) return controller.abort(new Error("no answer in time"));
    if (!waiting) {
      waiting = true;
      onWait(state);
    }
    timer = setTimeout(tick, Math.min(LOOK_EVERY_MS, waitMs));
  };
  timer = setTimeout(tick, afterMs);
  return { signal: controller.signal, clear: () => clearTimeout(timer) };
}
