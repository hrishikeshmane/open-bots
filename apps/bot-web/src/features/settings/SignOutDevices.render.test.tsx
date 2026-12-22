// @vitest-environment jsdom
/**
 * Manage devices' Sign out and Sign out others, with the page's list held back: the server's live
 * list has not come, so the lost browser is only the launcher's row, with no session to end. The
 * words come from what the server answers after the press, never from that list.
 */
import type { AccessClientView } from "@open-bots/t3-adapter";
import { Atom } from "effect/reactivity";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const client = (sessionId: string, fields: Partial<AccessClientView> = {}): AccessClientView => ({ sessionId, name: "Chrome on Linux", described: "Chrome on Linux", ipAddress: null, kind: "desktop", current: false, connected: false, lastSeenAt: null, signedInAt: "2026-12-01T10:00:00.000Z", expiresAt: "2026-12-31T10:00:00.000Z", launcherDeviceId: null, launcherBrowserId: null, ...fields });
type Result = { ok: true; value: unknown } | { ok: false; status: number; error: string };
const fine: Result = { ok: true, value: {} };

/** The server's own store, and what the launcher answers. */
let stored: Array<AccessClientView> = [];
let stuck = false;
/** The launcher's browsers besides this one, as its live list has them. */
let listed: ReadonlyArray<typeof LOST> = [];
let launcher: { browsers: Result; phones: Result; one: Result } = { browsers: fine, phones: fine, one: fine };
const calls: Array<string> = [];
/** The page as the computer has it, or a phone's. */
let onPhone = false;

vi.mock("../../connection/client", () => ({
  t3: {
    access: {
      atom: () => Atom.make({ status: "loading", error: null, clients: [] }),
      signedIn: () => ({ ok: true, value: { clients: [...stored], openLinks: [] } }),
      revokeClient: ({ sessionId }: { sessionId: string }) => {
        calls.push(`end ${sessionId}`);
        if (!stuck) stored = stored.filter((one) => one.sessionId !== sessionId);
        return stuck ? { ok: false, error: "refused" } : { ok: true, value: undefined };
      },
      revokeLink: () => ({ ok: true, value: undefined }),
    },
    servers: { remove: () => (calls.push("remove"), { ok: true, value: undefined }) },
  },
}));
vi.mock("../../lib/commands", () => ({ runCommand: async (command: (input: unknown) => unknown, input: unknown) => command(input) }));
vi.mock("../../connection/hooks", () => ({ useActiveEnvironment: () => ({ environmentId: "env" }), setActiveEnvironment: () => {} }));
const control = { environmentId: "env", url: "http://127.0.0.1:1", token: "obb_x", device: false };
const said = (name: string, result: () => Result) => async (id?: string) => (calls.push(id === undefined ? name : `${name} ${id}`), result());
vi.mock("../../connection/control", () => ({
  useLauncherControl: () => control,
  useIsPhoneCredential: () => onPhone,
  setLauncherControl: () => void calls.push("forget key"),
  launcherControlClient: () => ({
    browsers: { signOutOthers: said("browsers", () => launcher.browsers), revoke: said("browser", () => launcher.one) },
    devices: { revokeAll: said("phones", () => launcher.phones), revoke: said("phone", () => launcher.one), signOut: said("sign out", () => launcher.one) },
  }),
}));
const LOST = { id: "brw_1", label: "Lost laptop", createdAt: "2026-12-01T10:00:00.000Z", lastSeenAt: "2026-12-22T10:00:00.000Z", origin: null, current: false };
vi.mock("../../connection/launcherTopics", () => ({ browsersTopic: "browsers", devicesTopic: "devices", remoteTopic: "remote", remoteSetupTopic: "setup" }));
vi.mock("../../connection/launcherEvents", () => ({
  applyTopic: () => {},
  useLauncherTopic: (topic: string) => (topic === "browsers" ? { status: "ready", value: { browsers: [{ ...LOST, id: "brw_me", label: "This one", current: true }, ...listed], legacyUntil: null } } : topic === "devices" ? { status: "ready", value: { devices: [], openCodes: 0 } } : { status: "loading", value: null }),
}));
vi.mock("../../lib/devices", () => ({ useDeviceSelf: () => ({ status: "loading" }), forgetDeviceSelf: () => {} }));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => () => undefined }));

const { DevicesSettings } = await import("./DevicesSettings");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  stored = [client("me", { current: true }), client("lost", { connected: true, launcherBrowserId: "brw_1" }), client("other", { name: "Safari on iOS" })];
  stuck = false;
  listed = [LOST];
  launcher = { browsers: fine, phones: fine, one: fine };
  calls.length = 0;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(createElement(DevicesSettings)));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const press = async (testId: string) => {
  const button = document.querySelector<HTMLElement>(`[data-testid=${testId}]`);
  if (button === null) throw new Error(`no ${testId}`);
  await act(async () => {
    button.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};
const message = () => host.querySelector("[data-testid=devices-message]")?.textContent ?? null;
const signOutOthers = async () => {
  await press("devices-sign-out-others");
  await press("devices-sign-out-others-confirm");
};
const signOutLost = async () => {
  const row = [...host.querySelectorAll<HTMLElement>("[data-testid=device-item]")].find((item) => item.textContent?.includes("Lost laptop"));
  if (row?.querySelector("[data-testid=device-sign-out]") === null) await act(async () => row.querySelector<HTMLElement>("[data-testid=device-open]")?.click());
  await press("device-sign-out");
  await press("device-sign-out-confirm");
};

describe("signing devices out before the server's list came", () => {
  it("Sign out others ends every session the server names, the launcher's keys first, and then says so", async () => {
    await signOutOthers();
    expect(calls).toEqual(["browsers", "phones", "end lost", "end other"]);
    expect(stored.map((one) => one.sessionId)).toEqual(["me"]);
    expect(message()).toBe("Every other device is signed out.");
  });

  it("says which are left, and stays to be pressed again", async () => {
    stuck = true;
    await press("devices-sign-out-others");
    // Its key ended, the launcher's row goes: the page lists nobody else, and the browser is still in.
    listed = [];
    await press("devices-sign-out-others-confirm");
    expect(host.querySelectorAll("[data-testid=device-item]").length).toBe(1);
    expect(message()).toBe("Still signed in: Chrome on Linux and Safari on iOS. Press Sign out others again.");
    stuck = false;
    await signOutOthers();
    expect(message()).toBe("Every other device is signed out.");
    expect(host.querySelector("[data-testid=devices-sign-out-others]")).toBeNull();
  });

  it("the launcher not ending the browsers' keys, or the phones', is never done", async () => {
    launcher = { ...launcher, browsers: { ok: false, status: 0, error: "OpenBots didn't answer." } };
    await signOutOthers();
    expect(message()).toBe("Your other devices may still reach this computer: OpenBots didn't answer. Press Sign out others again.");
    launcher = { ...launcher, browsers: fine, phones: { ok: false, status: 500, error: "no" } };
    await signOutOthers();
    expect(message()).toBe("Your other devices may still reach this computer: no. Press Sign out others again.");
  });

  it("one row's Sign out ends the session its row did not have yet, and no other", async () => {
    await signOutLost();
    expect(calls).toEqual(["browser brw_1", "end lost"]);
    expect(message()).toBe("Lost laptop is signed out.");
  });

  it("one row's Sign out that didn't take says so", async () => {
    stuck = true;
    await signOutLost();
    expect(message()).toBe("Lost laptop is still signed in. Press Sign out again.");
    stuck = false;
    launcher = { ...launcher, one: { ok: false, status: 500, error: "no" } };
    await signOutLost();
    expect(message()).toBe("Lost laptop may still reach this computer: no. Press Sign out again.");
  });
});

describe("Sign out this phone", () => {
  beforeEach(() => {
    onPhone = true;
    act(() => root.render(createElement(DevicesSettings)));
  });
  afterEach(() => {
    onPhone = false;
  });
  const signOut = async () => {
    await press("phone-sign-out");
    await press("phone-sign-out-confirm");
  };

  it("keeps its key and says it may still be signed in when the computer didn't answer; then tries again", async () => {
    launcher = { ...launcher, one: { ok: false, status: 0, error: "Can't reach your computer right now." } };
    await signOut();
    expect(calls).toEqual(["sign out"]);
    expect(host.textContent).toContain("Can't reach your computer right now. This phone may still be signed in there. Try again, or sign it out on the computer");
    launcher = { ...launcher, one: fine };
    await signOut();
    expect(calls).toEqual(["sign out", "sign out", "forget key", "remove"]);
  });

  it("a phone the computer signed out already forgets it", async () => {
    launcher = { ...launcher, one: { ok: false, status: 401, error: "gone" } };
    await signOut();
    expect(calls).toEqual(["sign out", "forget key", "remove"]);
  });
});
