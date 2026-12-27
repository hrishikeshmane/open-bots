// Control API routes for Settings › Computer's "Keeps running after a restart" switch: whether
// OpenBots starts by itself after this computer restarts (the always-on service), read from the
// service manager each time, and the switch's write. `admin`: it changes the computer, so a phone
// gets 403 local_only (scopes.mjs). The body is one boolean; the kind, the name, every path and
// command come from this install, never from the client.
//
// Neither direction stops the OpenBots serving this API (serviceCli.mjs `install({ adopt })`,
// `turnOff`): on starts the service beside it and the service's `openbots run` watches it; off
// disables the unit, the agent or the cron lines and leaves what runs until the next restart.
//
//   GET /v1/service              { on, available, reason, kind, installed, installedAt, notes, command, failure: null }
//                                `reason`: why it can't be turned on here (serviceCli.mjs serviceNodeProblem: the
//                                desktop app run from where it won't be after a restart), with `available: false`
//   PUT /v1/service { on: bool } the same, read back after the change; `failure` { message, command } when it failed
import * as os from "node:os";
import * as path from "node:path";

import { readInstall } from "../install.mjs";
import { launchdLabel, unitFile } from "../service.mjs";
import { createServiceCli } from "../serviceCli.mjs";
import { readServiceEnv, serviceEnvChanges } from "../serviceEnv.mjs";
import { GuardError } from "./fsguard.mjs";

export const SERVICE_ROUTE_SCOPES = Object.freeze({
  "GET /v1/service": "admin",
  "PUT /v1/service": "admin",
});

/** The command that turns it on by hand (it asks in the terminal about what it may keep). */
export const ON_COMMAND = "openbots service install";

/** The command that turns it off for restarts by hand, per kind (none stops OpenBots). */
export function offCommand(kind, name, uid = process.getuid?.() ?? 0) {
  if (kind === "systemd-user") return `systemctl --user disable ${unitFile(name)}`;
  // Not `launchctl disable`: its override outlives OpenBots (service.mjs managerCommands). Moving
  // the plist out of LaunchAgents is what Off does; the job keeps running until the next restart.
  if (kind === "launchd") return `rm ~/Library/LaunchAgents/${launchdLabel(name)}.plist`;
  return "openbots service uninstall";
}

/**
 * What the switch says besides on or off, as text with a command to copy (never a question in the
 * browser): lingering that needs an administrator, and a key in OpenBots' own environment that the
 * service won't have after a restart.
 */
export function serviceNotes({ state, secrets = [], user = "$(id -un)" }) {
  const notes = [];
  if (state.on && state.lingerNeeded) notes.push({ id: "linger", text: "To start it at boot, before anyone logs in, run this once:", command: `sudo loginctl enable-linger ${user}` });
  if (state.on && secrets.length > 0) {
    notes.push({ id: "secret", text: `${secrets.join(" and ")} ${secrets.length === 1 ? "isn't" : "aren't"} kept for after a restart. To keep ${secrets.length === 1 ? "it" : "them"}, run this in a terminal:`, command: "openbots setup --service" });
  }
  return notes;
}

/**
 * The switch for the state dir `root`: `view()` and `set(on)`. `run`, `home`, `platform`, `uid`,
 * `env` and `runtime` (the Node it runs on: serviceCli.mjs serviceNodeProblem) are injected by
 * tests (a fake manager; nothing on the computer is touched).
 */
export function createServiceSwitch({ root, dev = false, run, home = os.homedir(), platform = process.platform, uid = process.getuid?.(), env = process.env, user = safeUser(), runtime = {} }) {
  const layout = { root, runDir: path.join(root, "run"), logDir: path.join(root, "logs"), dev };
  const fail = (message, word) => {
    throw Object.assign(new Error(message), { word });
  };
  const refuse = async () => fail("OpenBots is running here: nothing is stopped or started from Settings", "SERVICE_FAILED");
  const cli = createServiceCli({
    layout,
    values: {},
    say: () => {},
    die: fail,
    // This process is the running OpenBots: it is up, and the switch never stops or starts it.
    ops: { running: () => true, waitRunning: async () => ({ up: true }), waitStopped: async () => false, startDetached: refuse, stopDetached: refuse },
    ...(run ? { run } : {}),
    home,
    platform,
    uid,
    runtime,
  });
  const view = (failure = null) => {
    const record = readInstall(layout)?.service;
    if (dev) return { on: false, available: false, reason: null, kind: null, installed: false, installedAt: null, notes: [], command: ON_COMMAND, dev: true, failure };
    const state = cli.bootState();
    let secrets = [];
    try {
      if (state.on) secrets = serviceEnvChanges(readServiceEnv(layout) ?? {}, env).secrets;
    } catch {
      // service.env that can't be read safely: `openbots status` says why
    }
    return {
      on: state.on,
      available: state.available,
      reason: state.blocked ?? null,
      kind: state.kind,
      installed: record !== null && typeof record === "object" && typeof record?.kind === "string",
      installedAt: state.installedAt,
      notes: serviceNotes({ state, secrets, user }),
      command: ON_COMMAND,
      failure,
    };
  };
  let queue = Promise.resolve();
  const set = (on) => {
    const next = queue.then(async () => {
      if (dev) throw new GuardError(409, "a dev stack doesn't keep itself running after a restart (`npm run dev` starts it)", "dev_stack");
      const before = readInstall(layout)?.service ?? null;
      // Never a service that can't start: why, and no command (the same reason stops it in a terminal).
      const blocked = on ? cli.bootState().blocked : null;
      if (blocked) return view({ message: blocked, command: null });
      try {
        if (on) await cli.install({ adopt: true, quietIfCurrent: true });
        else await cli.turnOff();
        return view();
      } catch (error) {
        const after = readInstall(layout)?.service ?? before;
        return view({ message: String(error?.message ?? error).split("\n")[0], command: on ? ON_COMMAND : offCommand(after?.kind ?? null, after?.name ?? "openbots", uid) });
      }
    });
    queue = next.catch(() => {});
    return next;
  };
  return { view, set };
}

function safeUser() {
  try {
    return os.userInfo().username || "$(id -un)";
  } catch {
    return "$(id -un)";
  }
}

/** `root`: the state dir; `readJson`: the server's (JSON only, so a cross-origin call is preflighted). */
export function serviceRoutes({ root, dev = false, readJson, service = createServiceSwitch({ root, dev }) }) {
  return [
    ["GET", ["v1", "service"], () => service.view()],
    ["PUT", ["v1", "service"], async (request) => {
      const body = await readJson(request, 256);
      const keys = body !== null && typeof body === "object" && !Array.isArray(body) ? Object.keys(body) : null;
      if (keys === null || keys.length !== 1 || keys[0] !== "on" || typeof body.on !== "boolean") throw new GuardError(400, "a JSON object: { on: true or false }");
      return service.set(body.on);
    }],
  ];
}
