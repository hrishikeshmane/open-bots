/** Forgetting a computer on the phone: it is forgotten only once the computer confirmed the sign-out, or when told to anyway. */
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

let answer: () => Promise<unknown> = async () => ({ ok: true, value: { revoked: true } });
let key: { device: boolean } | null = null;
const calls: Array<string> = [];

vi.mock("react-native", () => ({ Platform: { OS: "ios", isPad: false } }));
vi.mock("./client", () => ({ t3: { servers: { remove: "remove" } }, runCommand: async (command: string) => (calls.push(command), { ok: true, value: undefined }) }));
vi.mock("./control", () => ({
  controlClientFor: () => (key === null ? null : { devices: { signOut: () => (calls.push("sign out"), answer()) } }),
  launcherControl: () => key,
  nativeFetch: () => Promise.reject(new Error("unused")),
  setActiveHost: () => {},
  setLauncherControl: (_id: string, value: unknown) => {
    if (value === null) key = null;
  },
}));

const { forgetHost, signsOutOf } = await import("./pair");

beforeEach(() => {
  key = { device: true };
  calls.length = 0;
  answer = async () => ({ ok: true, value: { revoked: true } });
});

describe("forgetting a computer on the phone", () => {
  it("signs out there first, then forgets it", async () => {
    expect(await forgetHost("env")).toEqual({ told: true });
    expect(calls).toEqual(["sign out", "remove"]);
    expect(key).toBeNull();
  });

  it("keeps it, and its key, when the computer didn't confirm; anyway forgets it without asking", async () => {
    answer = async () => ({ ok: false, status: 0, error: "Can't reach your computer right now." });
    expect(await forgetHost("env")).toEqual({ told: false, error: "Can't reach your computer right now." });
    expect(calls).toEqual(["sign out"]);
    expect(key).not.toBeNull();
    expect(await forgetHost("env", { anyway: true })).toEqual({ told: true });
    expect(calls).toEqual(["sign out", "remove"]);
    expect(key).toBeNull();
  });

  it("a computer paired with its own key has no sign-out to wait for", async () => {
    key = { device: false };
    expect(signsOutOf("env")).toBe(false);
    expect(await forgetHost("env")).toEqual({ told: true });
    expect(calls).toEqual(["remove"]);
  });
});
