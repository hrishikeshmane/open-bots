import { describe, expect, it } from "vite-plus/test";

import { catalogCategories, searchTemplates } from "./catalog.ts";
import { BOT_TEMPLATES } from "./templates.ts";

const ids = (list: ReadonlyArray<{ readonly id: string }>) => list.map((template) => template.id);

describe("the New Bot catalog", () => {
  it("lists every template in order for a blank query", () => {
    expect(ids(searchTemplates(""))).toEqual(ids(BOT_TEMPLATES));
    expect(ids(searchTemplates("   "))).toEqual(ids(BOT_TEMPLATES));
  });

  it("finds by word prefix, any case and accent, every word", () => {
    expect(ids(searchTemplates("meet"))).toContain("meeting-prep");
    expect(ids(searchTemplates("MEETING"))).toContain("meeting-prep");
    expect(ids(searchTemplates("réceipts"))).toEqual(["expense-manager"]);
    expect(ids(searchTemplates("gmail receipts"))).toEqual(["expense-manager"]);
    expect(searchTemplates("zzz-nothing")).toEqual([]);
  });

  it("finds by app name", () => {
    expect(ids(searchTemplates("google calendar"))).toContain("chief-of-staff");
  });

  it("filters by category, alone or with a query", () => {
    const work = searchTemplates("", "Work");
    expect(work.length).toBeGreaterThan(0);
    expect(work.every((template) => template.category === "Work")).toBe(true);
    expect(ids(searchTemplates("inbox", "Personal"))).not.toContain("inbox-triage");
    expect(ids(searchTemplates("inbox", "Work"))).toContain("inbox-triage");
  });

  it("offers a chip only for a category with templates", () => {
    const chips = catalogCategories();
    expect(chips.length).toBeGreaterThan(1);
    for (const chip of chips) expect(searchTemplates("", chip).length).toBeGreaterThan(0);
  });
});
