import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("../../lib/files", () => ({ useBotFiles: () => ({}) }));
const { areaCount } = await import("./FilesPage");

const file = { name: "a.md" } as never;

describe("a Files area's count", () => {
  it("is not shown for an empty area: its sentence already says Nothing yet", () => {
    expect(areaCount({ status: "ready", files: [], truncated: false }, 0, false)).toBeNull();
    expect(areaCount({ status: "loading" }, 0, false)).toBeNull();
  });

  it("counts what there is, and what matches a search", () => {
    expect(areaCount({ status: "ready", files: [file], truncated: false }, 1, false)).toBe("1 file");
    expect(areaCount({ status: "ready", files: [file, file], truncated: true }, 2, false)).toBe("2+ files");
    expect(areaCount({ status: "ready", files: [file, file], truncated: false }, 1, true)).toBe("1 of 2");
  });
});
