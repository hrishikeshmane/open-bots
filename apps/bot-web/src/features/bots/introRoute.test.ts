import { describe, expect, it } from "vite-plus/test";

import { chatSlugOf } from "./introRoute";

describe("chatSlugOf (where the creation intro may go out)", () => {
  it("is the Bot's home chat route only", () => {
    expect(chatSlugOf("/bots/travel-planner")).toBe("travel-planner");
    expect(chatSlugOf("/bots/travel-planner/")).toBe("travel-planner");
    expect(chatSlugOf("/bots/caf%C3%A9")).toBe("café");
  });

  it("never a Bot's other pages (Connect apps comes first), system pages or raw threads", () => {
    for (const path of ["/bots/travel-planner/apps", "/bots/travel-planner/edit", "/bots/new", "/bots/new/blank", "/bots/import", "/bots/hidden", "/threads/env/t1", "/", "/bots", "/bots/%E0%A4%A"]) {
      expect(chatSlugOf(path), path).toBeNull();
    }
  });
});
