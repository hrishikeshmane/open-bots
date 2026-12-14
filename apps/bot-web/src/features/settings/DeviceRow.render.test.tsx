// @vitest-environment jsdom
/**
 * Manage devices' row (QA e-09): one line per device, the rest one tap away: when it was paired and
 * last seen, what it is, where it signed in from, and its Sign out.
 */
import type { AccessClientView } from "@open-bots/t3-adapter";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { DeviceRow, deviceRows, deviceTitles } = await import("./DevicesSettings");

const NOW = Date.parse("2026-11-07T12:00:00.000Z");
const client = (sessionId: string, fields: Partial<AccessClientView> = {}): AccessClientView => ({
  sessionId,
  name: "Chrome on Linux",
  described: "Chrome on Linux",
  ipAddress: "192.168.1.20",
  kind: "desktop",
  current: false,
  connected: false,
  lastSeenAt: "2026-11-07T11:00:00.000Z",
  signedInAt: "2026-11-01T10:00:00.000Z",
  expiresAt: "2026-12-01T10:00:00.000Z",
  launcherDeviceId: null,
  launcherBrowserId: null,
  ...fields,
});

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function draw(clients: ReadonlyArray<AccessClientView>, onSignOut = vi.fn()) {
  const items = deviceRows(clients, []);
  const titles = deviceTitles(items);
  act(() => root.render(createElement("div", null, items.map((item) => createElement(DeviceRow, { item, key: item.key, now: NOW, onSignOut, title: titles.get(item.key) ?? item.name })))));
  return { items, onSignOut };
}
const rows = () => [...host.querySelectorAll<HTMLElement>("[data-testid=device-row]")];
const minute = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

describe("Manage devices: a row a person can tell apart (QA e-09)", () => {
  it("two browsers T3 can only call \"Chrome on Linux\" read differently, each on one line", () => {
    draw([client("s1"), client("s2", { signedInAt: "2026-11-04T10:00:00.000Z" })]);
    const [first, second] = rows().map((row) => row.querySelector("[title]")?.textContent ?? "");
    expect(first).toMatch(/^Chrome on Linux · paired /);
    expect(second).toMatch(/^Chrome on Linux · paired /);
    expect(first).not.toBe(second);
    // One line: the name, the time it was seen and nothing else until a tap.
    expect(rows()[0]!.querySelector("[data-testid=device-seen]")?.textContent).toBe("1 hr ago");
    expect(host.querySelector("[data-testid=device-details]")).toBeNull();
    expect(host.querySelector("[data-testid=device-sign-out]")).toBeNull();
  });

  it("a tap opens when it was paired and last seen, what it is, where from, and Sign out; a second tap closes it", () => {
    const { items, onSignOut } = draw([client("s1", { name: "Work laptop" })]);
    const open = host.querySelector<HTMLButtonElement>("[data-testid=device-open]")!;
    expect(open.getAttribute("aria-expanded")).toBe("false");
    act(() => open.click());
    expect(open.getAttribute("aria-expanded")).toBe("true");
    const lines = [...host.querySelectorAll("[data-testid=device-details] li")].map((line) => line.textContent);
    expect(lines).toEqual([`Paired ${minute("2026-11-01T10:00:00.000Z")}`, `Last seen ${minute("2026-11-07T11:00:00.000Z")}`, "Chrome on Linux from 192.168.1.20"]);
    act(() => host.querySelector<HTMLButtonElement>("[data-testid=device-sign-out]")!.click());
    expect(onSignOut).toHaveBeenCalledWith(items[0]);
    act(() => open.click());
    expect(host.querySelector("[data-testid=device-details]")).toBeNull();
  });

  it("this device: \"This device\", Online now, and no Sign out in its details", () => {
    draw([client("s1", { current: true, connected: true })]);
    expect(rows()[0]!.textContent).toContain("This device");
    expect(rows()[0]!.querySelector("[data-testid=device-seen]")?.textContent).toBe("Online now");
    act(() => host.querySelector<HTMLButtonElement>("[data-testid=device-open]")!.click());
    expect(host.querySelector("[data-testid=device-sign-out]")).toBeNull();
  });
});
