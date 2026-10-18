import { describe, expect, it } from "vite-plus/test";

import { settingsSectionOf } from "./sections";

describe("settingsSectionOf", () => {
  it("opens a section by its id, an anchor inside it, or General", () => {
    expect(settingsSectionOf("#safety")).toBe("safety");
    expect(settingsSectionOf("handoffs")).toBe("safety");
    expect(settingsSectionOf("#this-device")).toBe("notifications");
    expect(settingsSectionOf("#devices")).toBe("phone");
    expect(settingsSectionOf("#diagnostics")).toBe("advanced");
    expect(settingsSectionOf("")).toBe("general");
    expect(settingsSectionOf("#nope")).toBe("general");
  });
});
