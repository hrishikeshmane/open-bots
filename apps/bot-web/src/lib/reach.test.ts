import { describe, expect, it } from "vite-plus/test";

import * as worker from "../sw/routes";
import { LAST_OPEN_KEY, launcherRestarting, META_CACHE, reachCopy, reachState, RESTART_CAP_MS } from "./reach";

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
    // The computer answers, so OpenBots runs there: `start` would only say so; `status` says why its server doesn't (qa-3 h-14).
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

  it("a server a live launcher can't bring back is not called a restart past the cap (a crash loop, qa-3 h-14)", () => {
    const down = Date.parse("2026-12-14T01:00:00.000Z");
    expect(launcherRestarting({ live: true, stopping: null }, down + 5_000, RESTART_CAP_MS, down)).toBe(true);
    expect(launcherRestarting({ live: true, stopping: null }, down + RESTART_CAP_MS - 1, RESTART_CAP_MS, down)).toBe(true);
    expect(launcherRestarting({ live: true, stopping: null }, down + RESTART_CAP_MS, RESTART_CAP_MS, down)).toBe(false);
    expect(launcherRestarting({ live: true, stopping: null }, down + 10 * 60_000, RESTART_CAP_MS, down)).toBe(false);
  });
});
