import { describe, expect, it } from "vite-plus/test";

import { badgedFavicon, badgeTitle, pageTitle } from "./badge";


describe("badge", () => {
  it("counts the Bots that need you in the title", () => {
    expect(badgeTitle(0)).toBe("OpenBots");
    expect(badgeTitle(2)).toBe("(2) OpenBots");
    expect(badgeTitle(250)).toBe("(99+) OpenBots");
    expect(badgeTitle(0, "Chief of Staff")).toBe("Chief of Staff · OpenBots");
    expect(badgeTitle(2, "Settings")).toBe("(2) Settings · OpenBots");
  });
  it("puts a dot on the favicon, in a colour that can't break out of the SVG", () => {
    expect(decodeURIComponent(badgedFavicon("#e08a00"))).toContain('fill="#e08a00"');
    expect(decodeURIComponent(badgedFavicon('red"/><script>'))).toContain('fill="#e08a00"');
    expect(decodeURIComponent(badgedFavicon("rgb(224, 138, 0)"))).toContain('fill="rgb(224, 138, 0)"');
  });
});

describe("pageTitle (QA Q-14: the tab names the page)", () => {
  const nameOf = { bot: (slug: string) => (slug === "chief" ? "Chief of Staff" : slug), room: (slug: string) => (slug === "ops" ? "Ops room" : null) };
  it("names a Bot's chats by the Bot, its other pages after it, and the fixed pages by name", () => {
    expect(pageTitle("/tasks", nameOf)).toBe("Tasks");
    expect(pageTitle("/bots/chief", nameOf)).toBe("Chief of Staff");
    expect(pageTitle("/bots/chief/", nameOf)).toBe("Chief of Staff");
    expect(pageTitle("/bots/chief/chats/thread-1", nameOf)).toBe("Chief of Staff");
    expect(pageTitle("/bots/chief/memory", nameOf)).toBe("Memory · Chief of Staff");
    expect(pageTitle("/settings", nameOf)).toBe("Settings");
    expect(pageTitle("/bots/new", nameOf)).toBe("New Bot");
    // The form, blank or from a template: the page, never a Bot called "new".
    expect(pageTitle("/bots/new/blank", nameOf)).toBe("New Bot");
    expect(pageTitle("/bots/new/chief-of-staff", nameOf)).toBe("New Bot");
    expect(pageTitle("/bots/search", nameOf)).toBe("Search");
    expect(pageTitle("/rooms/ops", nameOf)).toBe("Ops room");
    expect(pageTitle("/rooms/gone", nameOf)).toBe("Group chat");
    expect(pageTitle("/rooms/new", nameOf)).toBe("New group chat");
  });
  it("leaves Home and unknown pages to the app's name", () => {
    expect(pageTitle("/", nameOf)).toBeNull();
    expect(pageTitle("/nowhere", nameOf)).toBeNull();
  });
});
