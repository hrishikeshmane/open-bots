import { describe, expect, it } from "vite-plus/test";

import * as worker from "../sw/routes";
import { LAST_OPEN_KEY, META_CACHE, reachCopy, reachState } from "./reach";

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
    expect(reachCopy("server-down", { local: true, waiting: null, cli: "npm run t3 --" }).body).toContain("`npm run t3 -- start`");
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
