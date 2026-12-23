// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vite-plus/test";

import { forgetKept, markSignedOut } from "./keptData";
import { fingerprint, forgetPress, lostPress, PRESS_KEEP_MS, pressWaits, rememberPress, sendRemembered } from "./pressedAnswers";

const press = (requestId: string, at: number, environmentId = "env-a") => ({ environmentId, requestId, choice: "Allow once", edited: false, what: fingerprint(["approval", "Run a command?", "npm test"]), at });
const asked = fingerprint(["approval", "Run a command?", "npm test"]);

afterEach(() => localStorage.clear());

describe("a remembered press", () => {
  it("is found for the same request asking the same thing, until it is forgotten", () => {
    rememberPress(press("r1", 1_000));
    expect(lostPress("env-a", "r1", asked, 2_000)?.choice).toBe("Allow once");
    expect(lostPress("env-b", "r1", asked, 2_000)).toBeNull();
    forgetPress("env-a", "r1");
    expect(lostPress("env-a", "r1", asked, 2_000)).toBeNull();
  });

  it("of a Deny that took a waiting Allow's place stays when the Allow ends", async () => {
    let end: (value: null) => void = () => {};
    const allow = sendRemembered(press("r1", 1_000), () => new Promise<null>((resolve) => (end = resolve)));
    pressWaits("env-a", "r1");
    expect(lostPress("env-a", "r1", asked, 2_000)?.waited).toBe(true);
    void sendRemembered({ ...press("r1", 1_500), choice: "Deny" }, () => new Promise<null>(() => {}));
    end(null);
    await allow;
    expect(lostPress("env-a", "r1", asked, 2_000)).toMatchObject({ choice: "Deny" });
    expect(lostPress("env-a", "r1", asked, 2_000)?.waited).toBeUndefined();
  });

  it("is dropped when the request asks something else now", () => {
    rememberPress(press("r1", 1_000));
    expect(lostPress("env-a", "r1", fingerprint(["approval", "Run a command?", "npm test && rm -rf ~"]), 2_000)).toBeNull();
    expect(lostPress("env-a", "r1", asked, 2_000)).toBeNull();
  });

  it(`is dropped ${PRESS_KEEP_MS / 60_000} minutes after the press`, () => {
    rememberPress(press("r1", 1_000));
    expect(lostPress("env-a", "r1", asked, 1_000 + PRESS_KEEP_MS - 1)).not.toBeNull();
    expect(lostPress("env-a", "r1", asked, 1_000 + PRESS_KEEP_MS)).toBeNull();
    expect(localStorage.getItem("openbots:pressed:v1")).toBeNull();
  });

  it("is deleted with the rest of a server's kept data on sign-out and on Forget, and only that server's", () => {
    const now = Date.now();
    rememberPress(press("r1", now));
    rememberPress(press("r2", now, "env-b"));
    markSignedOut("env-a");
    expect(lostPress("env-a", "r1", asked)).toBeNull();
    expect(lostPress("env-b", "r2", asked)).not.toBeNull();
    forgetKept("env-b");
    expect(lostPress("env-b", "r2", asked)).toBeNull();
    expect(localStorage.getItem("openbots:pressed:v1")).toBeNull();
  });

  it("keeps no words of the card: only its id, the label and a hash", () => {
    rememberPress(press("r1", 1_000));
    const kept = localStorage.getItem("openbots:pressed:v1") ?? "";
    expect(kept).not.toContain("npm test");
    expect(kept).not.toContain("Run a command");
  });
});
