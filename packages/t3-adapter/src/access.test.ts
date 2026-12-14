import { describe, expect, it } from "vite-plus/test";

import { sortAccessClients, toAccessClient, type AccessClientView } from "./access.ts";

const session = (overrides: Record<string, unknown> = {}, client: Record<string, unknown> = {}) =>
  ({
    sessionId: "s1",
    subject: "owner",
    scopes: [],
    method: "browser-session-cookie",
    client: { label: "bot-web", deviceType: "desktop", os: "macOS", browser: "Chrome", ...client },
    issuedAt: "2026-11-01T10:00:00.000Z",
    expiresAt: "2026-12-01T10:00:00.000Z",
    lastConnectedAt: "2026-11-07T09:00:00.000Z",
    connected: false,
    current: false,
    ...overrides,
  }) as never;

describe("signed-in devices (T3's access stream)", () => {
  it("names a browser by its device, not the pairing tool's label", () => {
    expect(toAccessClient(session())).toEqual({
      sessionId: "s1",
      name: "Chrome on macOS",
      described: "Chrome on macOS",
      ipAddress: null,
      kind: "desktop",
      current: false,
      connected: false,
      lastSeenAt: "2026-11-07T09:00:00.000Z",
      signedInAt: "2026-11-01T10:00:00.000Z",
      expiresAt: "2026-12-01T10:00:00.000Z",
      launcherDeviceId: null,
      launcherBrowserId: null,
    });
  });

  it("marks a browser paired with a link with its launcher token, named by its device", () => {
    const browser = toAccessClient(session({}, { label: "bot-web:brw_0123456789abcdef" }));
    expect(browser).toMatchObject({ name: "Chrome on macOS", kind: "desktop", launcherBrowserId: "brw_0123456789abcdef", launcherDeviceId: null });
  });

  it("keeps a label a person gave, and falls back when the browser is unknown", () => {
    expect(toAccessClient(session({}, { label: "Work laptop" }))?.name).toBe("Work laptop");
    // What it is and where it signed in from stay beside a given name (T3's clients list shows both).
    expect(toAccessClient(session({}, { label: "Work laptop", ipAddress: "192.168.1.20" }))).toMatchObject({ name: "Work laptop", described: "Chrome on macOS", ipAddress: "192.168.1.20" });
    expect(toAccessClient(session({}, { label: undefined, os: undefined, browser: undefined, deviceType: "tablet" }))?.name).toBe("A tablet");
  });

  it("leaves out the launcher's own sessions and agent clients", () => {
    for (const label of ["openbots-notifier", "openbots-launcher", "openbots-scripts", "openbots-setup"]) {
      expect(toAccessClient(session({}, { label }))).toBeNull();
    }
    expect(toAccessClient(session({}, { label: undefined, deviceType: "bot" }))).toBeNull();
  });

  it("marks a phone paired through remote access with its launcher device", () => {
    const phone = toAccessClient(session({}, { label: "openbots-device:dev_0123456789abcdef", deviceType: "unknown", os: "iOS", browser: "Safari" }));
    expect(phone).toMatchObject({ name: "Safari on iOS", kind: "mobile", launcherDeviceId: "dev_0123456789abcdef" });
  });

  it("puts this device first, then the live ones, then the latest seen", () => {
    const view = (sessionId: string, fields: Partial<AccessClientView>): AccessClientView => ({ ...toAccessClient(session({ sessionId }))!, ...fields });
    const sorted = sortAccessClients([
      view("old", { lastSeenAt: "2026-10-01T00:00:00.000Z" }),
      view("live", { connected: true }),
      view("me", { current: true, lastSeenAt: null }),
      view("recent", { lastSeenAt: "2026-11-07T00:00:00.000Z" }),
    ]);
    expect(sorted.map((client) => client.sessionId)).toEqual(["me", "live", "recent", "old"]);
  });
});
