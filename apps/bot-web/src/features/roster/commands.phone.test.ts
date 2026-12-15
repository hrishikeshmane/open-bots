// @vitest-environment jsdom
/**
 * What the phone layout's palette leaves out (CommandPalette.tsx `keyboardOnly`): the shortcut
 * sheet, as the phone's account sheet does (qa-5 F5). Its key still works where there are keys.
 */
import { describe, expect, it } from "vite-plus/test";

const { rosterCommands } = await import("./commands");

describe("roster commands on a phone", () => {
  it("marks the palette's Keyboard shortcuts as about the keys, and only it", () => {
    const listed = rosterCommands.filter((command) => command.palette !== false);
    expect(listed.filter((command) => command.keyboardOnly === true).map((command) => command.id)).toEqual(["roster.shortcuts"]);
    expect(rosterCommands.find((command) => command.id === "roster.shortcuts")?.shortcut).toBe("mod+/");
  });
});
