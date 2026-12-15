import { describe, expect, it } from "vite-plus/test";

import { appLocale } from "./index.ts";

describe("appLocale", () => {
  it("writes dates and numbers in the app's language: another language's locale takes plain English", () => {
    expect(appLocale("ar-EG")).toBe("en");
    expect(appLocale("de-DE")).toBe("en");
    expect(appLocale("ja")).toBe("en");
    const time = new Intl.DateTimeFormat(appLocale("ar-EG"), { hour: "numeric", minute: "2-digit", timeZone: "UTC" }).format(Date.UTC(2026, 11, 15, 10, 22));
    expect(time).toMatch(/^10:22\s?AM$/);
    expect((1234).toLocaleString(appLocale("ar-EG"))).toBe("1,234");
  });

  it("keeps a person's own English (24-hour clock, day-first dates)", () => {
    expect(appLocale("en-GB")).toBe("en-GB");
    expect(appLocale("en-US")).toBe("en-US");
    expect(appLocale("EN-in")).toBe("EN-in");
  });
});
