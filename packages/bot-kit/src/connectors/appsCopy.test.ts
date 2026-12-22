import { describe, expect, it } from "vite-plus/test";

import { revocationLine } from "./appsCopy.ts";

describe("what a Disconnect did at the service", () => {
  it("says revoked only when the vault said so", () => {
    expect(revocationLine("automatic", "Google")).toBe("Google's access is revoked too.");
    expect(revocationLine("manual", "Google")).toBe("Also remove OpenBots' access in your Google account settings.");
    expect(revocationLine(null, "Google")).toBe("OpenBots may still have access at Google: check your Google account settings.");
  });
});
