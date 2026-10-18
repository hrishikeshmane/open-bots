import { describe, expect, it } from "vite-plus/test";

import { codeBlockFromPre, type HastNode, markChecklists, takeChecklistItemState } from "./hast";
import { extractFenceLanguage, shikiLanguage } from "./highlight";

const text = (value: string): HastNode => ({ type: "text", value });
const el = (tagName: string, children: HastNode[] = [], properties: Record<string, unknown> = {}) =>
  ({ type: "element", tagName, properties, children }) satisfies HastNode;
const checkbox = (checked: boolean) => el("input", [], { type: "checkbox", checked, disabled: true });

describe("takeChecklistItemState", () => {
  it("reads and removes a GFM task checkbox (tight list)", () => {
    const done = el("li", [checkbox(true), text(" "), text("Ship it")], { className: ["task-list-item"] });
    const open = el("li", [checkbox(false), text(" "), text("Later")]);
    expect(takeChecklistItemState(done)).toBe("done");
    expect(done.children).toEqual([text("Ship it")]);
    expect(takeChecklistItemState(open)).toBe("open");
    expect(open.children).toEqual([text("Later")]);
  });

  it("finds the checkbox inside the first paragraph of a loose item", () => {
    const li = el("li", [text("\n"), el("p", [checkbox(true), text(" "), text("Done")]), text("\n")]);
    expect(takeChecklistItemState(li)).toBe("done");
    expect(li.children?.[1]).toEqual(el("p", [text("Done")]));
  });

  it("strips a leading ✓ or ✔ glyph and one space", () => {
    const strong = el("strong", [text("Calendar")]);
    const li = el("li", [text("✓ "), strong, text(" — resolved")]);
    expect(takeChecklistItemState(li)).toBe("done");
    expect(li.children).toEqual([strong, text(" — resolved")]);

    const heavy = el("li", [text("✔️Inbox cleared")]);
    expect(takeChecklistItemState(heavy)).toBe("done");
    expect(heavy.children).toEqual([text("Inbox cleared")]);
  });

  it("leaves ordinary items alone", () => {
    const li = el("li", [text("Buy ✓ milk")]);
    expect(takeChecklistItemState(li)).toBeNull();
    expect(li.children).toEqual([text("Buy ✓ milk")]);
    expect(takeChecklistItemState(el("li", [el("strong", [text("✓ bold")])]))).toBeNull();
  });
});

describe("markChecklists", () => {
  it("marks items, and a list made only of them", () => {
    const tree = el("root", [
      el("ul", [text("\n"), el("li", [text("✓ A")]), text("\n"), el("li", [text("✔ B")]), text("\n")]),
      el("ul", [el("li", [text("✓ C")]), el("li", [text("plain")])]),
    ]);
    markChecklists(tree);
    const [all, mixed] = tree.children;
    expect(all?.properties).toHaveProperty("dataChecklist", "");
    expect(all?.children?.[1]?.properties).toHaveProperty("dataChecklistItem", "done");
    expect(mixed?.properties).not.toHaveProperty("dataChecklist");
    expect(mixed?.children?.[0]?.properties).toHaveProperty("dataChecklistItem", "done");
    expect(mixed?.children?.[1]?.properties).not.toHaveProperty("dataChecklistItem");
  });
});

describe("code blocks", () => {
  it("reads a fenced block's code and language class", () => {
    const pre = el("pre", [el("code", [text("const a = 1;\n")], { className: ["language-ts"] })]);
    expect(codeBlockFromPre(pre)).toEqual({ code: "const a = 1;\n", className: "language-ts" });
    expect(codeBlockFromPre(el("pre", [text("raw")]))).toBeNull();
  });

  it("maps fence languages to Shiki ids", () => {
    expect(extractFenceLanguage("language-TypeScript")).toBe("TypeScript");
    expect(extractFenceLanguage(undefined)).toBeNull();
    expect(shikiLanguage("TypeScript")).toBe("typescript");
    expect(shikiLanguage("gitignore")).toBe("ini");
    expect(shikiLanguage(null)).toBe("text");
  });
});
