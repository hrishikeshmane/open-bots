/**
 * The words a route owns under /bots/ and /rooms/ (New Bot, New group chat, Hidden Bots, …) are
 * never a Bot's or a room's slug: bot-kit's RESERVED_SEGMENTS is the one list, `uniqueSlug` (Bots)
 * and the launcher's `roomSlugOf` (rooms) skip it. A new sibling route fails here until its word
 * is on the list. A room saved with such a slug before the launcher reserved it still opens.
 */
import { RESERVED_SEGMENTS } from "@open-bots/bot-kit/domain";
import { createMemoryHistory, createRouter } from "@tanstack/react-router";
import { describe, expect, it } from "vite-plus/test";

import { buildRouteTree } from "./router";
import { botPath, roomPath, selectionFromPath } from "./shell/selection";

const router = createRouter({ routeTree: buildRouteTree(), history: createMemoryHistory({ initialEntries: ["/"] }) });
const fullPaths = Object.values(router.routesById).map((route) => (route as { fullPath: string }).fullPath);

describe("route words", () => {
  it("reserves every fixed word a route owns right under /bots/ and /rooms/", () => {
    const owned = new Set<string>();
    for (const fullPath of fullPaths) {
      const [first, second] = fullPath.split("/").filter(Boolean);
      if ((first === "bots" || first === "rooms") && second !== undefined && !second.startsWith("$")) owned.add(second);
    }
    expect([...owned].sort()).toEqual(expect.arrayContaining(["hidden", "import", "new", "pinned", "search"]));
    for (const word of owned) expect(RESERVED_SEGMENTS.has(word), `/${word} is a route: add "${word}" to bot-kit domain/slug.ts RESERVED_SEGMENTS`).toBe(true);
  });

  it("opens a room saved as `new` before it was reserved, at /rooms/~new, and New group chat stays /rooms/new", () => {
    const link = router.buildLocation({ to: "/rooms/$slug", params: { slug: "new" } });
    expect(link.pathname).toBe("/rooms/~new");
    expect(roomPath("new")).toBe("/rooms/~new");
    const matched = router.matchRoutes("/rooms/~new").at(-1);
    expect(matched?.fullPath).toBe("/rooms/$slug");
    expect(matched?.params).toMatchObject({ slug: "new" });
    expect(selectionFromPath("/rooms/~new")).toEqual({ kind: "room", slug: "new" });
    expect(router.matchRoutes("/rooms/new").at(-1)?.fullPath).toBe("/rooms/new");
    const settings = router.matchRoutes("/rooms/~new/settings").at(-1);
    expect(settings?.fullPath).toBe("/rooms/$slug/settings");
    expect(settings?.params).toMatchObject({ slug: "new" });
  });

  it("leaves every other room's address as it was", () => {
    expect(router.buildLocation({ to: "/rooms/$slug", params: { slug: "launch-crew" } }).pathname).toBe("/rooms/launch-crew");
    expect(roomPath("launch-crew")).toBe("/rooms/launch-crew");
    expect(router.matchRoutes("/rooms/launch-crew").at(-1)?.params).toMatchObject({ slug: "launch-crew" });
    expect(selectionFromPath("/rooms/launch-crew")).toEqual({ kind: "room", slug: "launch-crew" });
  });

  it("opens a Bot whose hand-made folder is named like a page (\"new\") at /bots/~new, on every page under it, and New Bot stays /bots/new", () => {
    const botRoutes = fullPaths.filter((fullPath) => fullPath.startsWith("/bots/$slug"));
    expect(botRoutes.length).toBeGreaterThanOrEqual(10);
    for (const fullPath of botRoutes) {
      const filled = fullPath.replace("$slug", "~new").replace("$threadId", "t1");
      const matched = router.matchRoutes(filled).at(-1);
      expect(matched?.fullPath, filled).toBe(fullPath);
      expect(matched?.params, filled).toMatchObject({ slug: "new" });
      expect(router.buildLocation({ to: fullPath, params: { slug: "new", threadId: "t1" } } as never).pathname, fullPath).toBe(filled);
    }
    expect(botPath("new")).toBe("/bots/~new");
    expect(botPath("new", "chats/t1")).toBe("/bots/~new/chats/t1");
    expect(selectionFromPath("/bots/~new")).toEqual({ kind: "bot", slug: "new" });
    expect(selectionFromPath("/bots/~new/edit")).toEqual({ kind: "bot", slug: "new" });
    expect(router.matchRoutes("/bots/new").at(-1)?.fullPath).toBe("/bots/new/");
    expect(selectionFromPath("/bots/new")).toEqual({ kind: "none" });
  });

  it("leaves every other Bot's address as it was", () => {
    expect(router.buildLocation({ to: "/bots/$slug", params: { slug: "chief-of-staff" } }).pathname).toBe("/bots/chief-of-staff");
    expect(botPath("chief-of-staff", "edit")).toBe("/bots/chief-of-staff/edit");
    expect(router.matchRoutes("/bots/chief-of-staff/edit").at(-1)?.params).toMatchObject({ slug: "chief-of-staff" });
    expect(selectionFromPath("/bots/chief-of-staff")).toEqual({ kind: "bot", slug: "chief-of-staff" });
  });
});
