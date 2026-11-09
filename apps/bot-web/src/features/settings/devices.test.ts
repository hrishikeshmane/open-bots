import type { DeviceView } from "@open-bots/bot-kit/control";
import type { AccessClientView } from "@open-bots/t3-adapter";
import { describe, expect, it } from "vite-plus/test";

import { deviceItems } from "./DevicesSettings";

const client = (sessionId: string, fields: Partial<AccessClientView> = {}): AccessClientView => ({
  sessionId,
  name: "Chrome on macOS",
  kind: "desktop",
  current: false,
  connected: false,
  lastSeenAt: "2026-11-07T09:00:00.000Z",
  signedInAt: "2026-11-01T10:00:00.000Z",
  expiresAt: "2026-12-01T10:00:00.000Z",
  launcherDeviceId: null,
  ...fields,
});

const phone = (id: string, label: string): DeviceView => ({
  id,
  label,
  createdAt: "2026-11-02T08:00:00.000Z",
  lastSeenAt: "2026-11-06T08:00:00.000Z",
  origin: "https://openbots.example.ts.net",
  scopes: [],
  renewedAt: null,
});

describe("Settings › Computer › Manage devices: every signed-in device", () => {
  it("signs a browser out through the server, a phone through the launcher", () => {
    const items = deviceItems(
      [client("s-me", { current: true }), client("s-phone", { launcherDeviceId: "dev_1", kind: "mobile", name: "Safari on iOS" }), client("s-laptop")],
      [phone("dev_1", "Dana's iPhone")],
    );
    expect(items.map((item) => [item.name, item.current, item.sessionId, item.phone?.id ?? null])).toEqual([
      ["Chrome on macOS", true, "s-me", null],
      ["Dana's iPhone", false, null, "dev_1"],
      ["Chrome on macOS", false, "s-laptop", null],
    ]);
  });

  it("shows a phone once however many sessions it renewed into, and one with no live session too", () => {
    const items = deviceItems(
      [client("s1", { launcherDeviceId: "dev_1" }), client("s2", { launcherDeviceId: "dev_1" })],
      [phone("dev_1", "Phone A"), phone("dev_2", "Phone B")],
    );
    expect(items.map((item) => item.name)).toEqual(["Phone A", "Phone B"]);
    expect(items[1]).toMatchObject({ kind: "mobile", sessionId: null, phone: { id: "dev_2" } });
  });
});
