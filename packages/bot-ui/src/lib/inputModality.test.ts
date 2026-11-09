// @vitest-environment jsdom
import { describe, expect, it } from "vite-plus/test";

import { trackInputModality } from "./inputModality.ts";

const modality = () => document.documentElement.getAttribute("data-modality");

describe("trackInputModality", () => {
  it("marks <html> with the latest input: unset before any, then key or pointer", () => {
    trackInputModality();
    expect(modality()).toBeNull();
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: ",", metaKey: true, bubbles: true }));
    expect(modality()).toBe("keyboard");
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(modality()).toBe("pointer");
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(modality()).toBe("keyboard");
  });
});
