/**
 * A launcher token saved before each browser had its own (the one every browser on the computer
 * shared) is swapped once for this browser's own, so "Sign out others" elsewhere ends this one alone.
 */
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("./activeEnvironment", () => ({ readActiveEnvironmentPreference: () => "env", subscribeActiveEnvironment: () => () => {} }));
vi.mock("./keptData", () => ({ forgetKept: () => {} }));
vi.mock("./runtimeConfig", () => ({ remoteConfig: () => null, runtimeConfigReady: Promise.resolve() }));
vi.mock("../lib/bots/directorySnapshot", () => ({ dropDirectorySnapshot: () => {} }));

const store = new Map<string, string>();
Object.assign(globalThis, {
  window: {
    localStorage: { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value), removeItem: (key: string) => void store.delete(key) },
    addEventListener: () => {},
    removeEventListener: () => {},
  },
});

const { controlFromLink, launcherKeyOfThisPage, readLauncherControl, redeemLinkControl, setLauncherControl, upgradeLauncherToken } = await import("./control");

const URL = "http://127.0.0.1:4779";
const OWN = "obb_brw_0123456789abcdef.secret";

describe("a launcher token from before per-browser tokens", () => {
  beforeEach(() => store.clear());

  it("is swapped once for this browser's own, and saved for the same server", async () => {
    setLauncherControl("env", { url: URL, token: "old-shared" });
    const upgrade = vi.fn(async () => ({ ok: true as const, token: OWN }));
    await upgradeLauncherToken(readLauncherControl("env")!, upgrade);
    expect(upgrade).toHaveBeenCalledWith(URL, "old-shared");
    expect(readLauncherControl("env")).toMatchObject({ url: URL, token: OWN, device: false });
    await upgradeLauncherToken(readLauncherControl("env")!, upgrade);
    expect(upgrade).toHaveBeenCalledTimes(1);
  });

  it("is left as it is when the launcher refuses, and a phone's token is never sent there", async () => {
    setLauncherControl("env", { url: URL, token: "old-shared" });
    await upgradeLauncherToken(readLauncherControl("env")!, async () => ({ ok: false, status: 401, code: "upgrade_refused" }));
    expect(readLauncherControl("env")?.token).toBe("old-shared");
    setLauncherControl("env", { url: URL, token: "obd_dev_0123456789abcdef.x", device: true });
    const upgrade = vi.fn(async () => ({ ok: true as const, token: OWN }));
    await upgradeLauncherToken(readLauncherControl("env")!, upgrade);
    expect(upgrade).not.toHaveBeenCalled();
  });

  it("does not overwrite a token another tab saved meanwhile", async () => {
    setLauncherControl("env", { url: URL, token: "old-shared" });
    const before = readLauncherControl("env")!;
    await upgradeLauncherToken(before, async () => {
      setLauncherControl("env", { url: URL, token: "obb_brw_fedcba9876543210.other-tab" });
      return { ok: true as const, token: OWN };
    });
    expect(readLauncherControl("env")?.token).toBe("obb_brw_fedcba9876543210.other-tab");
  });
});

describe("a launcher behind a tunnel, whose clock is another computer's", () => {
  beforeEach(() => store.clear());

  it("is known by its link, and stays known: once saved, for this page's own key, and with a new token", async () => {
    const link = (away: string) => new globalThis.URL(`http://127.0.0.1:5174/pair?host=h&control=${encodeURIComponent(URL)}${away}#token=x&controlTicket=obt_1`);
    expect(controlFromLink(link(""))).toEqual({ url: URL, ticket: "obt_1" });
    const redeemed = await redeemLinkControl(controlFromLink(link("&away=1"))!, "pair", async () => ({ ok: true, token: "old-shared" }));
    if (!redeemed.ok) throw new Error(redeemed.error);
    setLauncherControl("env", redeemed.control);
    expect(readLauncherControl("env")).toMatchObject({ token: "old-shared", away: true });
    expect(launcherKeyOfThisPage("env")).toMatchObject({ away: true });
    await upgradeLauncherToken(readLauncherControl("env")!, async () => ({ ok: true, token: OWN }));
    expect(readLauncherControl("env")).toMatchObject({ token: OWN, away: true });
    setLauncherControl("env", { url: URL, token: OWN });
    expect(readLauncherControl("env")?.away).toBeUndefined();
  });
});

describe("the key this page's own sign-ins came with", () => {
  it("is the one it saved itself, whatever another tab saves after it; gone when it forgets the server", () => {
    setLauncherControl("page", { url: URL, token: OWN });
    const saved = JSON.parse(store.get("openbots:launcher-control:v2")!) as Record<string, { token: string }>;
    store.set("openbots:launcher-control:v2", JSON.stringify({ ...saved, page: { url: URL, token: "obb_brw_fedcba9876543210.other-tab" } }));
    expect(readLauncherControl("page")?.token).toBe("obb_brw_fedcba9876543210.other-tab");
    expect(launcherKeyOfThisPage("page")).toEqual({ url: URL, token: OWN });
    setLauncherControl("page", null);
    expect(launcherKeyOfThisPage("page")).toBeNull();
  });
});
