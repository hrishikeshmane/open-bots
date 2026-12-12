import { normalizeServiceStatus } from "@open-bots/bot-kit/control";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("@tanstack/react-router", () => ({ useLocation: () => "" }));

const { alwaysOnLine } = await import("./AlwaysOnRow");

describe("Settings › Keeps running after a restart: the row's line", () => {
  it("says what the launcher read, per kind and case", () => {
    expect(alwaysOnLine(normalizeServiceStatus({ on: true, available: true, kind: "systemd-user" }))).toBe("On: OpenBots starts again by itself after this computer restarts.");
    expect(alwaysOnLine(normalizeServiceStatus({ on: true, available: true, kind: "systemd-user", notes: [{ id: "linger", text: "x", command: "y" }] }))).toBe("On: after a restart, OpenBots starts again by itself once you log in.");
    expect(alwaysOnLine(normalizeServiceStatus({ on: true, available: true, kind: "launchd" }))).toBe("On: OpenBots starts again by itself when you log in to this Mac.");
    expect(alwaysOnLine(normalizeServiceStatus({ on: false, available: true }))).toBe("Off: OpenBots stops when this computer restarts, and your routines wait until you start it.");
    expect(alwaysOnLine(normalizeServiceStatus({ on: false, available: false }))).toMatch(/^This computer has no service manager/);
    expect(alwaysOnLine(normalizeServiceStatus({ installed: false, kind: null }))).toMatch(/run this once in a terminal on this computer:$/);
    // The desktop app run from where it won't be after a restart: the launcher's reason, not "no service manager".
    const blocked = normalizeServiceStatus({ on: false, available: false, reason: "OpenBots is running from its disk image, which is gone after a restart. Move OpenBots to Applications, open it from there, then turn this on" });
    expect(alwaysOnLine(blocked)).toBe("Off: OpenBots is running from its disk image, which is gone after a restart. Move OpenBots to Applications, open it from there, then turn this on.");
  });
});
