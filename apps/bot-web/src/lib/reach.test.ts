import { describe, expect, it } from "vite-plus/test";

import * as worker from "../sw/routes";
import { NOT_CONNECTED_ERROR } from "@open-bots/t3-adapter";

import { LAST_OPEN_KEY, launcherRestarting, META_CACHE, notSentLine, reachCause, reachCopy, reachState, RESTART_CAP_MS, withReachCause } from "./reach";

describe("the worker's names", () => {
  it("are the ones the page reads", () => {
    expect(META_CACHE).toBe(worker.META_CACHE);
    expect(LAST_OPEN_KEY).toBe(worker.LAST_OPEN_KEY);
  });
});

describe("reachState", () => {
  it("names the first hop that failed: this device, the computer, then the server", () => {
    expect(reachState({ online: false, appReachable: false, serverDown: true })).toBe("phone-offline");
    expect(reachState({ online: true, appReachable: false, serverDown: true })).toBe("computer-unreachable");
    expect(reachState({ online: true, appReachable: true, serverDown: true })).toBe("server-down");
    expect(reachState({ online: true, appReachable: null, serverDown: true })).toBe("server-down");
    expect(reachState({ online: true, appReachable: null, serverDown: false })).toBe("live");
  });
});

describe("who has the server's port (connection/serverPort.ts)", () => {
  const down = { online: true, appReachable: true, serverDown: true } as const;
  it("another program there reads as that, even while OpenBots restarts; nothing once the server is back", () => {
    expect(reachState({ ...down, port: "taken" })).toBe("port-taken");
    expect(reachState({ ...down, port: "taken", restarting: true })).toBe("port-taken");
    expect(reachState({ ...down, port: "taken", serverDown: false })).toBe("live");
    expect(reachState({ ...down, port: "taken", online: false })).toBe("phone-offline");
  });

  it("a launcher that doesn't answer here, or answers without a proof, though its own address answers, reads as that; one that said no is a server that is down", () => {
    for (const [port, state] of [["silent", "launcher-silent"], ["unproved", "launcher-unproved"]] as const) {
      expect(reachState({ ...down, port }), port).toBe(state);
      expect(reachState({ ...down, port, appReachable: false }), port).toBe("computer-unreachable");
      expect(reachState({ ...down, port, appReachable: null }), port).toBe("server-down");
    }
    for (const port of ["no", "yes", "no-key", null] as const) expect(reachState({ ...down, port }), String(port)).toBe("server-down");
  });

  it("the words say what to do: which command names the program, and which port a tunnel lacks", () => {
    const ports = { server: "4773", launcher: "4779" };
    const taken = reachCopy("port-taken", { local: true, waiting: null, ports });
    expect(taken).toMatchObject({ title: "Another program is using OpenBots' port", command: "openbots status" });
    expect(taken.body).toContain("Another program listens on port 4773");
    const silent = reachCopy("launcher-silent", { local: true, waiting: null, ports });
    expect(silent.body).toContain("Its port 4779 doesn't answer here, or takes more than 5 seconds each time");
    expect(silent.body).toContain("`-L 4779:127.0.0.1:4779`");
    expect(silent.command).toBeUndefined();
    // Not known any more, or another program's port: it says both, how to tell, and never that the port is silent.
    const unproved = reachCopy("launcher-unproved", { local: true, waiting: null, ports });
    expect(unproved).toMatchObject({ title: "OpenBots doesn't recognize this browser", command: "openbots status" });
    expect(unproved.body).toContain("another program answers on its port 4779");
    expect(unproved.body).toContain("connect this browser again");
    expect(unproved.body).not.toMatch(/tunnel|tabs/);
    for (const state of ["port-taken", "launcher-silent", "launcher-unproved"] as const) expect(reachCopy(state, { local: true, waiting: "Ops" }).title).toMatch(/^Ops is waiting, but /);
  });
});

describe("reachCopy", () => {
  it("says who is waiting, never offers to answer, and never names the internal server", () => {
    const waiting = reachCopy("computer-unreachable", { local: false, waiting: "Chief of Staff" });
    expect(waiting.title).toBe("Chief of Staff is waiting on your computer");
    expect(waiting.body).toMatch(/nothing is sent from here/i);
    expect(reachCopy("computer-unreachable", { local: true, waiting: null }).title).toBe("OpenBots isn't running on this computer");
    // Only a device that has the app saved is told it's looking at the saved copy (QA pass 2, shot 39).
    const stopped = reachCopy("computer-unreachable", { local: true, waiting: null, saved: false });
    expect(stopped.body).toBe("Start it by running this on this computer. This page reconnects by itself. Nothing can be answered until it's back.");
    expect(stopped.command).toBe("openbots start");
    expect(reachCopy("computer-unreachable", { local: true, waiting: null, cli: "npm run openbots --" }).command).toBe("npm run openbots -- start");
    // On a Mac it points to the OpenBots app first; in the app's own window it offers Start instead of a command.
    expect(reachCopy("computer-unreachable", { local: true, waiting: null, mac: true }).body).toMatch(/^Open the OpenBots app to start it, or run this on this computer\./);
    const app = reachCopy("computer-unreachable", { local: true, waiting: null, startable: true });
    expect(app.body).toMatch(/^Start it again from here\./);
    expect(app.command).toBeUndefined();
    expect(reachCopy("computer-unreachable", { local: false, waiting: null }).command).toBeUndefined();
    expect(reachCopy("computer-unreachable", { local: true, waiting: null, saved: true }).body).toMatch(/copy of the app saved here/);
    expect(reachCopy("computer-unreachable", { local: false, waiting: null, saved: false }).body).not.toMatch(/saved/);
    // The computer answers, so OpenBots runs there: `start` would only say so; `status` says why its server doesn't.
    expect(reachCopy("server-down", { local: true, waiting: null, cli: "npm run t3 --" }).body).toContain("`npm run t3 -- status` on it says why");
    for (const state of ["phone-offline", "computer-unreachable", "server-down"] as const) {
      for (const local of [true, false]) {
        for (const name of [null, "Ops"]) {
          const copy = reachCopy(state, { local, waiting: name });
          expect(`${copy.title} ${copy.body}`).not.toMatch(/\bt3\b/i);
        }
      }
    }
  });
});

describe("a restart reads as one (qa-fresh Q-05)", () => {
  it("says Restarting while a connection that was live is down, on this computer even when the page's own address is down too", () => {
    expect(reachState({ online: true, appReachable: true, serverDown: true, restarting: true })).toBe("restarting");
    expect(reachState({ online: true, appReachable: null, serverDown: true, restarting: true })).toBe("restarting");
    expect(reachState({ online: true, appReachable: false, serverDown: true, restarting: true, local: true })).toBe("restarting");
    // A phone that can't reach the computer can't tell a restart from sleep.
    expect(reachState({ online: true, appReachable: false, serverDown: true, restarting: true, local: false })).toBe("computer-unreachable");
    expect(reachState({ online: false, appReachable: false, serverDown: true, restarting: true, local: true })).toBe("phone-offline");
    expect(reachState({ online: true, appReachable: true, serverDown: false, restarting: true })).toBe("live");
  });

  it("asks nobody to run a command while it restarts", () => {
    for (const waiting of [null, "Chief of Staff"]) {
      for (const local of [true, false]) {
        const copy = reachCopy("restarting", { local, waiting, cli: "openbots" });
        expect(copy.command).toBeUndefined();
        expect(`${copy.title} ${copy.body}`).not.toMatch(/start it|run this|openbots start/i);
      }
    }
    expect(reachCopy("restarting", { local: true, waiting: null }).title).toBe("Restarting…");
  });

  it("says it only on the launcher's word: never for a stop on purpose, a launcher gone without a word, or one never heard", () => {
    const at = "2026-12-11T22:00:00.000Z";
    const now = Date.parse(at) + 1_000;
    // Its supervisor answers and isn't stopping: it brings the server back by itself.
    expect(launcherRestarting({ live: true, stopping: null }, now)).toBe(true);
    // `openbots restart`: its last word, kept after it went.
    expect(launcherRestarting({ live: false, stopping: { for: "restart", at } }, now)).toBe(true);
    // Stopped on purpose: not running, at once.
    expect(launcherRestarting({ live: false, stopping: { for: "stop", at } }, now)).toBe(false);
    expect(launcherRestarting({ live: true, stopping: { for: "stop", at } }, now)).toBe(false);
    // Gone without a word (killed), or never heard by this page.
    expect(launcherRestarting({ live: false, stopping: null }, now)).toBe(false);
    expect(launcherRestarting(null, now)).toBe(false);
    // A restart that never came back: not running once the cap has passed.
    expect(launcherRestarting({ live: false, stopping: { for: "restart", at } }, Date.parse(at) + RESTART_CAP_MS - 1)).toBe(true);
    expect(launcherRestarting({ live: false, stopping: { for: "restart", at } }, Date.parse(at) + RESTART_CAP_MS)).toBe(false);
  });

  it("a server a live launcher can't bring back is not called a restart past the cap (a crash loop)", () => {
    const down = Date.parse("2026-12-14T01:00:00.000Z");
    expect(launcherRestarting({ live: true, stopping: null }, down + 5_000, RESTART_CAP_MS, down)).toBe(true);
    expect(launcherRestarting({ live: true, stopping: null }, down + RESTART_CAP_MS - 1, RESTART_CAP_MS, down)).toBe(true);
    expect(launcherRestarting({ live: true, stopping: null }, down + RESTART_CAP_MS, RESTART_CAP_MS, down)).toBe(false);
    expect(launcherRestarting({ live: true, stopping: null }, down + 10 * 60_000, RESTART_CAP_MS, down)).toBe(false);
  });
});

describe("one sentence for each reason OpenBots can't be reached", () => {
  it("the notice's title is the cause a failed message and a toast say", () => {
    for (const [state, local] of [["computer-unreachable", true], ["computer-unreachable", false], ["server-down", true], ["phone-offline", false]] as const) {
      expect(reachCopy(state, { local, waiting: null }).title).toBe(reachCause(state, local));
    }
    expect(reachCause("computer-unreachable", true)).toBe("OpenBots isn't running on this computer");
    expect(reachCause("computer-unreachable", false)).toBe("Can't reach your computer");
    expect(reachCause("server-down", true)).toBe("OpenBots' server isn't answering");
    expect(reachCause("live", true)).toBeNull();
  });

  it("a send that failed on the connection says the cause the page knows, and plain Not sent once it is back", () => {
    const stopped = reachCause("computer-unreachable", true);
    expect(notSentLine(NOT_CONNECTED_ERROR, stopped)).toBe("Not sent: OpenBots isn't running on this computer");
    expect(notSentLine(null, stopped)).toBe("Not sent: OpenBots isn't running on this computer");
    expect(notSentLine(NOT_CONNECTED_ERROR, null)).toBeNull();
    // Any other reason keeps its own words, reachable or not.
    expect(notSentLine("That message is too long.", stopped)).toBe("That message is too long.");
    expect(notSentLine("That message is too long.", null)).toBe("That message is too long.");
  });

  it("a toast says the cause in place of the connection sentence, and leaves anything else alone", () => {
    const stopped = reachCause("computer-unreachable", true);
    expect(withReachCause(NOT_CONNECTED_ERROR, stopped)).toBe("OpenBots isn't running on this computer.");
    expect(withReachCause(`Couldn't send it now: ${NOT_CONNECTED_ERROR}`, stopped)).toBe("Couldn't send it now: OpenBots isn't running on this computer.");
    expect(withReachCause(NOT_CONNECTED_ERROR, null)).toBe(NOT_CONNECTED_ERROR);
    expect(withReachCause("Couldn't save that", stopped)).toBe("Couldn't save that");
  });
});
