import { describe, expect, it } from "vite-plus/test";

import { routinesAttention } from "./routinesAttention";

const none = { limitsProblem: false, limitPaused: false, waiting: false, flagged: null };

describe("the Routines section's Needs you line (review G2)", () => {
  it("names the real cause, the limits first", () => {
    expect(routinesAttention({ ...none, limitsProblem: true, limitPaused: true })).toBe("The limits file is damaged");
    expect(routinesAttention({ ...none, limitPaused: true, waiting: true })).toBe("Automatic work is paused");
    expect(routinesAttention({ ...none, waiting: true })).toBe("A routine's run waits on you");
    expect(routinesAttention({ ...none, flagged: { title: "Morning brief", marker: "Failed", modelMissing: false } })).toBe("Morning brief · Failed");
    expect(routinesAttention({ ...none, flagged: { title: "Morning brief", marker: "Paused", modelMissing: true } })).toBe("Morning brief: its model isn't on this computer");
  });

  it("is null when nothing needs you", () => {
    expect(routinesAttention(none)).toBeNull();
  });
});
