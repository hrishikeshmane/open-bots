import { describe, expect, it } from "vite-plus/test";

import { sortAccessClients, toAccessClient, toSignedInNow, type AccessClientView } from "./access.ts";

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
    // A machine linked to this one is in the same list, by its own name.
    expect(toAccessClient(session({}, { label: "T3 Code · Work laptop" }))?.name).toBe("Work laptop");
    // What it is and where it signed in from stay beside a given name (T3's clients list shows both).
    expect(toAccessClient(session({}, { label: "Work laptop", ipAddress: "192.168.1.20" }))).toMatchObject({ name: "Work laptop", described: "Chrome on macOS", ipAddress: "192.168.1.20" });
    expect(toAccessClient(session({}, { label: undefined, os: undefined, browser: undefined, deviceType: "tablet" }))?.name).toBe("A tablet");
  });

  it("leaves out only the sessions the computer issued to itself, never one that calls itself that", () => {
    for (const label of ["openbots-notifier", "openbots-launcher", "openbots-scripts", "openbots-setup", undefined]) {
      expect(toAccessClient(session({ subject: "cli-issued-session" }, { label, deviceType: "bot" }))).toBeNull();
    }
    expect(toAccessClient(session({ subject: "cli" }, { label: "t3 cli", deviceType: "bot" }))).toBeNull();
    // A label and a device type are what the client said: a paired one can't hide behind them.
    expect(toAccessClient(session({ subject: "one-time-token" }, { label: "openbots-launcher" }))).toMatchObject({ sessionId: "s1", name: "openbots-launcher" });
    expect(toAccessClient(session({ subject: "one-time-token" }, { label: undefined, deviceType: "bot" }))).toMatchObject({ sessionId: "s1", kind: "unknown" });
    expect(toAccessClient(session({ subject: "mcp-client" }, { label: "An agent", deviceType: "bot" }))).toMatchObject({ name: "An agent" });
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

  it("one fresh answer: every device and every unused link, and nothing from a later event", () => {
    const payload = { pairingLinks: [{ id: "link-1", label: "openbots-device:dev_0123456789abcdef" }, { id: "link-2" }], clientSessions: [session({ sessionId: "other" }), session({ sessionId: "me", current: true }), session({ sessionId: "cli", subject: "cli-issued-session" })] };
    const now = toSignedInNow({ version: 1, revision: 1, type: "snapshot", payload } as never);
    expect(now?.clients.map((client) => client.sessionId)).toEqual(["me", "other"]);
    expect(now?.openLinks).toEqual([{ id: "link-1", launcherDeviceId: "dev_0123456789abcdef", launcherBrowserId: null }, { id: "link-2", launcherDeviceId: null, launcherBrowserId: null }]);
    expect(toSignedInNow({ version: 1, revision: 2, type: "clientRemoved", payload: { sessionId: "other" } } as never)).toBeNull();
  });
});
