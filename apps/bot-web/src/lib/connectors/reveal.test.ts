/**
 * `revealDetailsSection` opens "{Name} settings" (the route modal) at a page: the panel's safety
 * foot, its Needs you row and the profile's "Asks first" line go through it (shell design §5).
 */
import { describe, expect, it, vi } from "vite-plus/test";

import { botSettingsPageOf, revealAppsSection, revealDetailsSection } from "./index";

describe("revealDetailsSection", () => {
  it("opens the Bot's settings at the page, a panel section's old id mapped to its page", () => {
    const navigate = vi.fn();
    revealDetailsSection(navigate, "inbox", "details.rules");
    revealDetailsSection(navigate, "inbox", "apps");
    revealAppsSection(navigate, "ana");
    expect(navigate.mock.calls).toEqual([
      [{ to: "/bots/$slug/edit", params: { slug: "inbox" }, search: { section: "rules" } }],
      [{ to: "/bots/$slug/edit", params: { slug: "inbox" }, search: { section: "apps" } }],
      [{ to: "/bots/$slug/edit", params: { slug: "ana" }, search: { section: "apps" } }],
    ]);
  });

  it("replaces the entry when asked (already inside the modal: one visit, one history entry)", () => {
    const navigate = vi.fn();
    revealDetailsSection(navigate, "inbox", "rules", { replace: true });
    expect(navigate).toHaveBeenCalledWith({ to: "/bots/$slug/edit", params: { slug: "inbox" }, search: { section: "rules" }, replace: true });
  });

  it("maps every old panel section to a Bot settings page", () => {
    expect(["details.identity", "details.rules", "connectors.apps", "details.overview", "details.routines", "details.memory", "files.section", "details.chats"].map(botSettingsPageOf)).toEqual([
      "profile",
      "rules",
      "apps",
      "usage",
      "routines",
      "memory",
      "files",
      "chats",
    ]);
  });
});
