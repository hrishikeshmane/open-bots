import { describe, expect, it } from "vite-plus/test";

import { keyboardAppHeight } from "./PhoneViewport";

describe("keyboardAppHeight", () => {
  it("gives the shell the room above an iOS keyboard (layout viewport kept, visual one shrunk)", () => {
    expect(keyboardAppHeight({ layoutHeight: 844, visualHeight: 508, scale: 1 })).toBe(508);
    expect(keyboardAppHeight({ layoutHeight: 844, visualHeight: 507.6, scale: 1 })).toBe(508);
  });

  it("leaves the shell at 100dvh without a keyboard, and when Android resized the layout viewport itself", () => {
    expect(keyboardAppHeight({ layoutHeight: 844, visualHeight: 844, scale: 1 })).toBeNull();
    expect(keyboardAppHeight({ layoutHeight: 508, visualHeight: 508, scale: 1 })).toBeNull();
  });

  it("ignores a browser toolbar's small change and a pinch zoom", () => {
    expect(keyboardAppHeight({ layoutHeight: 844, visualHeight: 770, scale: 1 })).toBeNull();
    expect(keyboardAppHeight({ layoutHeight: 844, visualHeight: 422, scale: 2 })).toBeNull();
  });
});
