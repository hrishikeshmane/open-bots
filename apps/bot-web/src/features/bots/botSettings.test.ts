import { describe, expect, it } from "vite-plus/test";

import { validateBotSettingsSearch } from "./botSettings";

describe("Bot settings' ?section=", () => {
  it("keeps only a non-empty string section in the URL", () => {
    expect(validateBotSettingsSearch({ section: "apps", other: "x" })).toEqual({ section: "apps" });
    expect(validateBotSettingsSearch({ section: "" })).toEqual({});
    expect(validateBotSettingsSearch({ section: ["apps"] })).toEqual({});
  });
});
