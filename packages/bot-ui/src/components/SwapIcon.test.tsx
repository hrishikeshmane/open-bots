// @vitest-environment jsdom
/**
 * A copy button's icon confirms the copy: the check swaps in (opacity, scale from 0.9) once something changed,
 * never on mount (a reply's code blocks don't pop their buttons as they render), and the swap is
 * keyboard-instant (data-pointer-motion). Reduced motion keeps only the fade (the scale is motion-safe).
 */
import { CheckIcon, CopyIcon } from "lucide-react";
// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as fs from "node:fs";
// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { SwapIcon } from "./SwapIcon";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const draw = (shown: "first" | "second") => act(() => root.render(<SwapIcon first={<CopyIcon className="size-3" />} second={<CheckIcon className="size-3" />} shown={shown} />));
const icon = () => host.querySelector("svg")!;
const swaps = () => icon().classList.contains("starting:opacity-0");

describe("SwapIcon", () => {
  it("draws the first icon still, then pops each change in, keyboard-instant", () => {
    draw("first");
    expect(icon().classList.contains("lucide-copy")).toBe(true);
    expect(swaps()).toBe(false);
    expect(icon().hasAttribute("data-pointer-motion")).toBe(false);
    const before = icon();
    draw("second");
    expect(icon()).not.toBe(before);
    expect(icon().classList.contains("lucide-check")).toBe(true);
    expect([...icon().classList]).toEqual(expect.arrayContaining(["size-3", "transition-[opacity,scale]", "duration-(--duration-swap)", "starting:opacity-0", "motion-safe:starting:scale-90"]));
    expect(icon().hasAttribute("data-pointer-motion")).toBe(true);
    draw("first");
    expect(icon().classList.contains("lucide-copy")).toBe(true);
    expect(swaps()).toBe(true);
  });

  it("mounted on its second icon (a button drawn already copied), draws it still", () => {
    draw("second");
    expect(swaps()).toBe(false);
  });

  it("leans on theme.css: --duration-swap is a feedback step, and data-pointer-motion holds still off a pointer", () => {
    const theme = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../styles/theme.css"), "utf8");
    expect(Number(/--duration-swap: (\d+)ms;/u.exec(theme)?.[1])).toBeLessThanOrEqual(160);
    expect(theme).toMatch(/:root:not\(\[data-modality="pointer"\]\)\s*:is\([^)]*\[data-pointer-motion\]\s*\)\s*\{\s*transition: none;/u);
  });
});
