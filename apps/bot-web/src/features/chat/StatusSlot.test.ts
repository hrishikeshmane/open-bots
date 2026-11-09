import { describe, expect, it } from "vite-plus/test";

import { statusSlot } from "./StatusSlot";

describe("statusSlot", () => {
  it("shows the first entry and counts the rest; opened, all of them in order", () => {
    expect(statusSlot(["provider", "queue", "edit-grant"], false)).toEqual({ shown: ["provider"], more: 2 });
    expect(statusSlot(["provider", "queue", "edit-grant"], true)).toEqual({ shown: ["provider", "queue", "edit-grant"], more: 0 });
    expect(statusSlot(["queue"], false)).toEqual({ shown: ["queue"], more: 0 });
    expect(statusSlot([], false)).toEqual({ shown: [], more: 0 });
  });
});
