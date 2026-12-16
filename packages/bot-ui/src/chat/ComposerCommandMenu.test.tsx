/** The composer's `/` and `@` menu rows: a name keeps the room it needs at a large text size. */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { ComposerCommandMenu } from "./ComposerCommandMenu";

const labelClass = (html: string, label: string) => new RegExp(`<span class="([^"]*)">${label}</span>`).exec(html)?.[1] ?? "";

describe("ComposerCommandMenu", () => {
  it("caps a name at 55% only when a description shares its row (a member's name alone takes the row)", () => {
    const html = renderToStaticMarkup(
      <ComposerCommandMenu
        activeItemId={null}
        items={[
          { id: "mention:ExpenseManager", type: "mention", mention: "ExpenseManager", label: "Expense Manager", description: "" },
          { id: "mention:Ops", type: "mention", mention: "Ops", label: "Operations Lead", description: "@Ops" },
        ]}
        listId="menu"
        onHighlightedItemChange={() => {}}
        onSelect={() => {}}
        triggerKind="mention"
      />,
    );
    expect(labelClass(html, "Expense Manager")).toContain("truncate");
    expect(labelClass(html, "Expense Manager")).not.toContain("max-w-[55%]");
    expect(labelClass(html, "Operations Lead")).toContain("max-w-[55%]");
  });
});
