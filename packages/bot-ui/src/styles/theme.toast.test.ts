/**
 * A toast's close (T3's corner orb, copied in components/toast.tsx) is 24px: theme.css grows its hit
 * area to 44px each way under a finger (a phone's width or a coarse pointer) with an invisible ::after
 * that reaches up and out (14px) and only 6px in, toward the toast's own action.
 */
// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as fs from "node:fs";
// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

const styles = path.dirname(fileURLToPath(import.meta.url));
const css = fs.readFileSync(path.join(styles, "theme.css"), "utf8");
const toast = fs.readFileSync(path.join(path.dirname(styles), "components", "toast.tsx"), "utf8");

describe("a toast's close under a finger", () => {
  it("is the 24px orb with an invisible reach of 14px up and out and 6px in where touch applies: 44px", () => {
    expect(toast).toMatch(/const toastCornerOrbClass = cn\(\s*"inline-flex size-6 /);
    expect(toast).toMatch(/data-slot="toast-close"/);
    const block = /@media \(max-width: 767px\), \(pointer: coarse\) \{\s*\[data-slot="toast-close"\]::after \{([^}]*)\}/.exec(css);
    expect(block?.[1]).toMatch(/content: "";/);
    expect(block?.[1]).toMatch(/position: absolute;/);
    const inset = /inset: (-?\d+)px (-?\d+)px (-?\d+)px (-?\d+)px;/.exec(block?.[1] ?? "")?.slice(1).map(Number);
    expect(inset).toEqual([-14, -14, -6, -6]);
    // 24px plus the reach: 44px tall (top + bottom) and wide (left + right).
    expect(24 - inset![0]! - inset![2]!).toBe(44);
    expect(24 - inset![1]! - inset![3]!).toBe(44);
  });
});
