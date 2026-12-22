import { describe, expect, it } from "vite-plus/test";

import { PHONE_SIGN_OUT_MS, phoneNotTold, signOutPhone } from "./phoneSignOut.ts";

const never = () => new Promise<never>(() => {});

describe("a phone signs itself out", () => {
  it("is signed out only when the computer answered, or had signed it out already", async () => {
    expect(await signOutPhone(async () => ({ ok: true, value: { revoked: true } }), never)).toEqual({ told: true });
    expect(await signOutPhone(async () => ({ ok: false, status: 401, error: "gone" }), never)).toEqual({ told: true });
  });

  it("isn't when nothing answered, the computer refused, or the call threw", async () => {
    expect(await signOutPhone(async () => ({ ok: false, status: 0, error: "Can't reach your computer right now." }), never)).toEqual({ told: false, error: "Can't reach your computer right now." });
    expect(await signOutPhone(async () => ({ ok: false, status: 503, error: "Busy." }), never)).toEqual({ told: false, error: "Busy." });
    expect(await signOutPhone(() => Promise.reject(new Error("offline")), never)).toEqual({ told: false, error: "Can't reach your computer right now." });
  });

  it("stops waiting for a computer that never answers", async () => {
    const waits: Array<number> = [];
    expect(await signOutPhone(never, async (ms) => void waits.push(ms))).toEqual({ told: false, error: "Can't reach your computer right now." });
    expect(waits).toEqual([PHONE_SIGN_OUT_MS]);
  });

  it("says the phone may still be signed in and what to do", () => {
    expect(phoneNotTold("Can't reach your computer right now.")).toBe("Can't reach your computer right now. This phone may still be signed in there. Try again, or sign it out on the computer: Settings › Computer › Manage devices.");
  });
});
