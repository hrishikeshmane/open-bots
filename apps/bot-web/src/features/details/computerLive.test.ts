// Why a Bot's browser didn't start, as the Computer tab says it (computerLive.ts startFailedText).
import { describe, expect, it } from "vite-plus/test";

import { startFailedText } from "./computerLive";

describe("a failed start, in the Computer tab's words", () => {
  it("keeps the launcher's sentence when it already names the browser, so it isn't said twice", () => {
    const libraries = "The browser for Bots needs libraries this computer doesn't have (libnss3.so), so it can't start yet: on Debian or Ubuntu, sudo apt install libnss3 (libasound2 on older releases).";
    expect(startFailedText(libraries)).toBe(libraries);
    expect(startFailedText("The browser could not start: timed out")).toBe("The browser could not start: timed out");
  });

  it("says what failed before any other reason", () => {
    expect(startFailedText("The launcher is busy.")).toBe("The browser didn't start: The launcher is busy.");
    expect(startFailedText("Browsers are off on this computer.")).toBe("The browser didn't start: Browsers are off on this computer.");
  });
});
