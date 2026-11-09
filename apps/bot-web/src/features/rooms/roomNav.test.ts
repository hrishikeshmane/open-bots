import { stepRoster } from "@open-bots/bot-kit/roster";
import { describe, expect, it } from "vite-plus/test";

import { navKeyOf, navTargets } from "./roomNav";

const order = navTargets([{ slug: "chief" }, { slug: "writer" }], [{ slug: "offsite-crew" }, { slug: "chief" }]);
const step = (from: Parameters<typeof navKeyOf>[0], delta: 1 | -1) => order.find((target) => target.slug === stepRoster(order, navKeyOf(from), delta))?.path;

describe("group chats in the sidebar's order (keys and palette)", () => {
  it("lists the Bots, then the group chats, each with where it opens", () => {
    expect(order.map((target) => target.path)).toEqual(["/bots/chief", "/bots/writer", "/rooms/offsite-crew", "/rooms/chief"]);
  });

  it("steps from the last Bot into the first group chat, and back", () => {
    expect(step({ kind: "bot", slug: "writer" }, 1)).toBe("/rooms/offsite-crew");
    expect(step({ kind: "room", slug: "offsite-crew" }, -1)).toBe("/bots/writer");
  });

  it("keeps a group chat apart from a Bot with the same slug", () => {
    expect(step({ kind: "room", slug: "offsite-crew" }, 1)).toBe("/rooms/chief");
    expect(step({ kind: "bot", slug: "chief" }, 1)).toBe("/bots/writer");
  });

  it("starts at an end from a page that is neither", () => {
    expect(step({ kind: "none" }, 1)).toBe("/bots/chief");
    expect(step({ kind: "none" }, -1)).toBe("/rooms/chief");
  });
});
