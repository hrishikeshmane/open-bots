import { describe, expect, it } from "vite-plus/test";

import { idleSince, presenceBody } from "./presence";

describe("presenceBody", () => {
  it("is exactly what the launcher's route accepts", () => {
    expect(presenceBody({ clientId: "abcdef0123456789abcdef01", slug: "chief-of-staff", visible: true, focused: false, idleMs: 1234.6 })).toEqual({ clientId: "abcdef0123456789abcdef01", view: { kind: "bot", slug: "chief-of-staff" }, visible: true, focused: false, idleMs: 1235 });
    expect(presenceBody({ clientId: "abcdef0123456789abcdef01", slug: null, visible: false, focused: false, idleMs: -5 })).toMatchObject({ view: null, idleMs: 0 });
    expect(presenceBody({ clientId: "abcdef0123456789abcdef01", slug: null, visible: true, focused: true, idleMs: 9e12 }).idleMs).toBe(86_400_000);
  });
});

describe("idleSince", () => {
  it("a page nobody has touched reports a day of idleness: no input yet is not attention", () => {
    expect(idleSince(null, 1_000_000)).toBe(86_400_000);
    expect(idleSince(999_000, 1_000_000)).toBe(1000);
    expect(idleSince(1_000_500, 1_000_000)).toBe(0);
  });
});
