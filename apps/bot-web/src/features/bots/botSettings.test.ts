import { describe, expect, it } from "vite-plus/test";

import { botSettingsSectionOf, validateBotSettingsSearch } from "./botSettings";

const pages = [{ id: "profile" }, { id: "rules" }, { id: "apps" }];

describe("Bot settings' ?section=", () => {
  it("names a registered page, else Profile (the first)", () => {
    expect(botSettingsSectionOf(pages, "rules")).toBe("rules");
    expect(botSettingsSectionOf(pages, "nope")).toBe("profile");
    expect(botSettingsSectionOf(pages, undefined)).toBe("profile");
    expect(botSettingsSectionOf(pages, 3)).toBe("profile");
  });

  it("keeps only a non-empty string section in the URL", () => {
    expect(validateBotSettingsSearch({ section: "apps", other: "x" })).toEqual({ section: "apps" });
    expect(validateBotSettingsSearch({ section: "" })).toEqual({});
    expect(validateBotSettingsSearch({ section: ["apps"] })).toEqual({});
  });
});
