import { describe, expect, it } from "vite-plus/test";

import { cn } from "./utils";

describe("cn", () => {
  it("lets a caller's size win at every width over a primitive's breakpoint size", () => {
    expect(cn("size-9 sm:size-8", "size-11")).toBe("size-11");
    expect(cn("flex min-h-8 sm:min-h-7 px-2", "min-h-14")).toBe("flex px-2 min-h-14");
    expect(cn("h-9 max-md:h-11", "h-6")).toBe("h-6");
    // `touch:` (a phone's width or a coarse pointer) gives way the same as the width it replaced.
    expect(cn("h-9 touch:h-11", "h-6")).toBe("h-6");
    expect(cn("h-9 touch:h-11", "w-10")).toBe("h-9 touch:h-11 w-10");
  });

  it("keeps a breakpoint class the caller does not set, or sets at the same breakpoint", () => {
    expect(cn("h-9 sm:h-8", "w-10")).toBe("h-9 sm:h-8 w-10");
    expect(cn("h-9 sm:h-8", "sm:h-10")).toBe("h-9 sm:h-10");
    expect(cn("sm:hover:bg-accent", "bg-surface")).toBe("sm:hover:bg-accent bg-surface");
  });

  it("merges inside one argument as tailwind-merge does (a cva base plus its variant)", () => {
    expect(cn("text-base sm:text-sm text-xs")).toBe("sm:text-sm text-xs");
    expect(cn("text-base sm:text-sm", false, "text-xs")).toBe("text-xs");
  });
});
