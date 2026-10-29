import { describe, expect, it } from "vite-plus/test";

import { SETTINGS_SECTIONS, settingsSectionOf } from "./sections";

describe("settingsSectionOf", () => {
  it("opens a section by its id, an anchor inside it, or General", () => {
    expect(settingsSectionOf("#safety")).toBe("safety");
    expect(settingsSectionOf("handoffs")).toBe("safety");
    expect(settingsSectionOf("#this-device")).toBe("notifications");
    expect(settingsSectionOf("#devices")).toBe("phone");
    expect(settingsSectionOf("#channels")).toBe("channels");
    expect(settingsSectionOf("#slack")).toBe("channels");
    expect(settingsSectionOf("#diagnostics")).toBe("advanced");
    expect(settingsSectionOf("")).toBe("general");
    expect(settingsSectionOf("#nope")).toBe("general");
    expect(settingsSectionOf("#your-name")).toBe("general");
  });
  it("puts Providers between General and Notifications, and lands the provider links there", () => {
    expect(SETTINGS_SECTIONS.map((section) => section.id)).toEqual(["general", "providers", "notifications", "channels", "phone", "safety", "advanced", "about"]);
    expect(settingsSectionOf("#providers")).toBe("providers");
    for (const anchor of ["#claude", "#codex", "#settings-file", "#builtin-providers"]) expect(settingsSectionOf(anchor)).toBe("providers");
    // Advanced keeps the launcher, the sandbox, MCP, apps and Diagnostics.
    for (const anchor of ["#sandbox", "#mcp", "#apps", "#diagnostics", "#bots-runtime"]) expect(settingsSectionOf(anchor)).toBe("advanced");
  });
});
