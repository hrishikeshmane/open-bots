import { describe, expect, it } from "vite-plus/test";

import { pushStatusLine } from "./pushAttention";

describe("the Notifications mark in Settings' side list", () => {
  it("shows only what the owner can fix in this browser", () => {
    expect(pushStatusLine("ok", "default")).toBe("Not allowed here");
    expect(pushStatusLine("denied", "denied")).toBe("Blocked here");
    expect(pushStatusLine("ok", "granted")).toBeNull();
    // Nothing to allow here: the device row says why, as today.
    for (const support of ["unsupported", "ios-install", "insecure", "worker-off", "dev"] as const) expect(pushStatusLine(support, "default"), support).toBeNull();
  });
});
