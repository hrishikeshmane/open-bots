import { describe, expect, it } from "vite-plus/test";

import { homeEmptyCopy } from "./homeCopy";

describe("homeEmptyCopy (simplify-v04 change 4)", () => {
  it("asks you to pick a Bot once there are some, and says it asks first", () => {
    expect(homeEmptyCopy(3)).toEqual({ title: "Pick a Bot to chat with", description: "Or make one. It asks before it acts." });
    expect(homeEmptyCopy(null).title).toBe("Pick a Bot to chat with");
  });

  it("points at the one path to a first Bot when there is none (v0.7: OpenBot)", () => {
    expect(homeEmptyCopy(0).title).toBe("No Bots yet");
    expect(homeEmptyCopy(0).description).toMatch(/^Start with OpenBot/);
  });

  it("never names plumbing", () => {
    for (const count of [0, 1, null]) expect(Object.values(homeEmptyCopy(count)).join(" ")).not.toMatch(/project|server|chats ·|Supervised/i);
  });
});
