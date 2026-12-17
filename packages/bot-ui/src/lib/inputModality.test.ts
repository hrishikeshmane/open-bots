// @vitest-environment jsdom
import { describe, expect, it } from "vite-plus/test";

import { scrollTravel, trackInputModality } from "./inputModality.ts";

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

describe("scrollTravel", () => {
  const press = (event: Event) => document.body.dispatchEvent(event);
  it("is smooth only after a pointer press with motion on; at once after a key, before any input, or under reduced motion", () => {
    delete document.documentElement.dataset.modality;
    delete document.documentElement.dataset.motion;
    trackInputModality();
    expect(scrollTravel()).toBe("auto");
    press(new Event("pointerdown", { bubbles: true }));
    expect(scrollTravel()).toBe("smooth");
    document.documentElement.dataset.motion = "reduced";
    expect(scrollTravel()).toBe("auto");
    delete document.documentElement.dataset.motion;
    press(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(scrollTravel()).toBe("auto");
  });
});
