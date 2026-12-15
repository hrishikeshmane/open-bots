import type { BrowserView, DeviceView } from "@open-bots/bot-kit/control";
import type { AccessClientView } from "@open-bots/t3-adapter";
import { describe, expect, it } from "vite-plus/test";

import { DEVICES_SHOWN, deviceRows, deviceTitles, signOutOtherSessions } from "./DevicesSettings";

const client = (sessionId: string, fields: Partial<AccessClientView> = {}): AccessClientView => ({
  sessionId,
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
  ...fields,
});

const token = (id: string, fields: Partial<BrowserView> = {}): BrowserView => ({
  id,
  label: "Chrome on Linux",
  createdAt: "2026-11-03T08:00:00.000Z",
  lastSeenAt: "2026-11-06T08:00:00.000Z",
  origin: "http://127.0.0.1:5174",
  current: false,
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

/** What each row's Sign out revokes: T3 sessions, or the launcher's phone. */
const signsOut = (rows: ReturnType<typeof deviceRows>) => rows.filter((row) => !row.current).map((row) => (row.phone !== null ? `phone ${row.phone.id}` : row.sessionIds));

describe("Settings › Computer › Manage devices: every signed-in device", () => {
  it("signs a browser out through the server, a phone through the launcher", () => {
    const rows = deviceRows(
      [client("s-me", { current: true }), client("s-phone", { launcherDeviceId: "dev_1", kind: "mobile", name: "Safari on iOS" }), client("s-laptop", { name: "Safari on macOS" })],
      [phone("dev_1", "Dana's iPhone")],
    );
    expect(rows.map((row) => [row.name, row.current, row.sessionIds, row.phone?.id ?? null])).toEqual([
      ["Chrome on macOS", true, ["s-me"], null],
      ["Dana's iPhone", false, [], "dev_1"],
      ["Safari on macOS", false, ["s-laptop"], null],
    ]);
  });

  it("shows a phone once however many sessions it renewed into, and one with no live session too", () => {
    const rows = deviceRows([client("s1", { launcherDeviceId: "dev_1" }), client("s2", { launcherDeviceId: "dev_1" })], [phone("dev_1", "Phone A"), phone("dev_2", "Phone B")]);
    expect(rows.map((row) => row.name)).toEqual(["Phone A", "Phone B"]);
    expect(rows[1]).toMatchObject({ kind: "mobile", sessionIds: [], phone: { id: "dev_2" } });
  });
});

describe("Settings › Computer › Manage devices: a name is not a device", () => {
  it("two computers whose browsers share a name are two rows, each signing out only itself (adv-opus B)", () => {
    const rows = deviceRows([client("me", { current: true }), client("work-laptop", { connected: true }), client("home-imac", { connected: true })], []);
    expect(signsOut(rows)).toEqual([["work-laptop"], ["home-imac"]]);
  });

  it("keeps browsers that share a name apart when they are offline too", () => {
    const rows = deviceRows([client("laptop", { lastSeenAt: "2026-11-07T10:00:00.000Z" }), client("imac", { lastSeenAt: "2026-11-05T09:00:00.000Z" })], []);
    expect(signsOut(rows)).toEqual([["laptop"], ["imac"]]);
  });

  it("folds a phone's sessions into its one row before the launcher lists it, and signs out all of them", () => {
    const rows = deviceRows(
      [
        client("p1", { launcherDeviceId: "dev_1", kind: "mobile", name: "Safari on iOS", lastSeenAt: "2026-11-05T09:00:00.000Z" }),
        client("p2", { launcherDeviceId: "dev_1", kind: "mobile", name: "Safari on iOS", connected: true, lastSeenAt: "2026-11-07T10:00:00.000Z" }),
      ],
      [],
    );
    expect(signsOut(rows)).toEqual([["p1", "p2"]]);
    // Online when any of them is, last seen when the latest was.
    expect(rows[0]).toMatchObject({ connected: true, lastSeenAt: "2026-11-07T10:00:00.000Z" });
  });

  it("keeps two phones apart under one name, listed by the launcher or not yet", () => {
    const sessions = [client("p1", { launcherDeviceId: "dev_1", kind: "mobile", name: "Safari on iOS" }), client("p2", { launcherDeviceId: "dev_2", kind: "mobile", name: "Safari on iOS" })];
    expect(signsOut(deviceRows(sessions, []))).toEqual([["p1"], ["p2"]]);
    expect(signsOut(deviceRows([], [phone("dev_1", "iPhone"), phone("dev_2", "iPhone")]))).toEqual(["phone dev_1", "phone dev_2"]);
  });
});

describe("Settings › Computer › Manage devices: a browser's own launcher token", () => {
  it("joins each browser's token to its session, so its Sign out ends both", () => {
    const rows = deviceRows([client("s-me", { current: true }), client("s-other", { launcherBrowserId: "brw_b" })], [], [token("brw_me", { current: true }), token("brw_b")]);
    expect(rows.map((row) => [row.key, row.current, row.sessionIds, row.browser?.id ?? null])).toEqual([
      ["s-me", true, ["s-me"], "brw_me"],
      ["s-other", false, ["s-other"], "brw_b"],
    ]);
  });

  it("lists a token with no session left as its own row, so Sign out others counts and ends it too", () => {
    const rows = deviceRows([client("s-me", { current: true })], [], [token("brw_me", { current: true }), token("brw_left", { label: "Firefox on Linux" })]);
    expect(rows.map((row) => [row.name, row.current, row.sessionIds, row.browser?.id ?? null])).toEqual([
      ["Chrome on macOS", true, ["s-me"], "brw_me"],
      ["Firefox on Linux", false, [], "brw_left"],
    ]);
  });

  it("never joins one token to two sessions", () => {
    const rows = deviceRows([client("a", { launcherBrowserId: "brw_x" }), client("b", { launcherBrowserId: "brw_x" })], [], [token("brw_x")]);
    expect(rows.map((row) => row.browser?.id ?? null)).toEqual(["brw_x", null]);
  });
});

describe("Settings › Computer › Manage devices: the ones you'd look for first", () => {
  it("lists this device, then the online ones, then the most recently seen", () => {
    const rows = deviceRows(
      [
        client("old", { lastSeenAt: "2026-10-01T09:00:00.000Z" }),
        client("recent", { lastSeenAt: "2026-11-07T09:00:00.000Z" }),
        client("online", { connected: true, lastSeenAt: "2026-11-02T09:00:00.000Z" }),
        client("me", { current: true, lastSeenAt: "2026-11-01T09:00:00.000Z" }),
        client("never", { lastSeenAt: null, signedInAt: "2026-09-01T10:00:00.000Z" }),
      ],
      [],
    );
    expect(rows.map((row) => row.key)).toEqual(["me", "online", "recent", "old", "never"]);
  });

  it("shows a handful before Show all, however many browsers were paired", () => {
    const many = Array.from({ length: 150 }, (_, index) => client(`s${index}`, { lastSeenAt: new Date(Date.UTC(2026, 10, 7, 0, index)).toISOString() }));
    const rows = deviceRows([...many, client("me", { current: true })], []);
    expect(DEVICES_SHOWN).toBeLessThanOrEqual(6);
    expect(rows.slice(0, DEVICES_SHOWN).map((row) => row.key)).toEqual(["me", "s149", "s148", "s147", "s146"].slice(0, DEVICES_SHOWN));
  });
});

describe("telling devices apart (QA e-09: every browser read \"Chrome on Linux\")", () => {
  const day = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric" });
  const minute = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

  it("adds when it was paired to a name two rows share, to the day, and keeps a name no other row has", () => {
    const rows = deviceRows([client("s1", { name: "Chrome on Linux", signedInAt: "2026-11-01T10:00:00.000Z" }), client("s2", { name: "Chrome on Linux", signedInAt: "2026-11-04T10:00:00.000Z" }), client("s3", { name: "Work laptop" })], []);
    const titles = deviceTitles(rows);
    expect(titles.get("s1")).toBe(`Chrome on Linux · paired ${day("2026-11-01T10:00:00.000Z")}`);
    expect(titles.get("s2")).toBe(`Chrome on Linux · paired ${day("2026-11-04T10:00:00.000Z")}`);
    expect(titles.get("s3")).toBe("Work laptop");
  });

  it("to the minute when two were paired the same day", () => {
    const rows = deviceRows([client("s1", { name: "Chrome on Linux", signedInAt: "2026-11-01T10:00:00.000Z" }), client("s2", { name: "Chrome on Linux", signedInAt: "2026-11-01T15:30:00.000Z" })], []);
    const titles = deviceTitles(rows);
    expect(titles.get("s1")).toBe(`Chrome on Linux · paired ${minute("2026-11-01T10:00:00.000Z")}`);
    expect(titles.get("s2")).toBe(`Chrome on Linux · paired ${minute("2026-11-01T15:30:00.000Z")}`);
    expect(titles.get("s1")).not.toBe(titles.get("s2"));
  });

  it("to the second when two were paired the same minute (a person pairing two browsers in a row)", () => {
    const second = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" });
    const rows = deviceRows([client("s1", { name: "Chrome on Linux", signedInAt: "2026-11-01T10:00:05.000Z" }), client("s2", { name: "Chrome on Linux", signedInAt: "2026-11-01T10:00:40.000Z" }), client("s3", { name: "Chrome on Linux", signedInAt: "2026-11-04T10:00:00.000Z" })], []);
    const titles = deviceTitles(rows);
    expect(titles.get("s1")).toBe(`Chrome on Linux · paired ${second("2026-11-01T10:00:05.000Z")}`);
    expect(new Set(["s1", "s2", "s3"].map((key) => titles.get(key))).size).toBe(3);
  });

  it("leaves this device's name as it is: \"This device\" beside it tells it apart", () => {
    const rows = deviceRows([client("s1", { name: "Chrome on Linux", current: true }), client("s2", { name: "Chrome on Linux" })], []);
    const titles = deviceTitles(rows);
    expect(titles.get("s1")).toBe("Chrome on Linux");
    expect(titles.get("s2")).toBe("Chrome on Linux");
  });

  it("keeps what it is and where it signed in from for the details", () => {
    const [row] = deviceRows([client("s1", { name: "Work laptop", described: "Chrome on Linux", ipAddress: "192.168.1.20" })], []);
    expect(row).toMatchObject({ name: "Work laptop", described: "Chrome on Linux", ipAddress: "192.168.1.20" });
  });
});

describe("Settings › Computer › Manage devices: Sign out other browsers", () => {
  it("also signs out a session the list showed only after the press (a browser that had just reloaded)", async () => {
    const me = client("s-me", { current: true });
    const older = client("s-old", { connected: false });
    // At the press the list has the other browser's older session; its live one shows a moment later.
    let clients = [me, older];
    const revoked: Array<string> = [];
    const failed = await signOutOtherSessions(
      () => deviceRows(clients, []),
      async (ids) => {
        revoked.push(...ids);
        clients = clients.filter((one) => !ids.includes(one.sessionId));
        return null;
      },
      {
        wait: async () => {
          if (!clients.some((one) => one.sessionId === "s-live")) clients = [...clients, client("s-live", { connected: true })];
        },
      },
    );
    expect(failed).toEqual([]);
    expect(revoked).toEqual(["s-old", "s-live"]);
  });

  it("never signs out this browser or a phone, signs each session out once, and names one it couldn't", async () => {
    const rows = () => deviceRows([client("s-me", { current: true }), client("s-phone", { launcherDeviceId: "dev_1" }), client("s-laptop", { name: "Safari on macOS" })], [phone("dev_1", "Dana's iPhone")]);
    const revoked: Array<string> = [];
    const failed = await signOutOtherSessions(rows, async (ids) => (revoked.push(...ids), "refused"), { wait: async () => {} });
    expect(revoked).toEqual(["s-laptop"]);
    expect(failed).toEqual(["Safari on macOS"]);
  });
});
