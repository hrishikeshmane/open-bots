import { describe, expect, it } from "vite-plus/test";

import { placeOfSection, tabOfPage } from "./panelNav";

describe("the Bot panel's place for an old settings link", () => {
  it("maps every page of the old {Name} settings to the same editor", () => {
    const page = (section: string | undefined) => {
      const place = placeOfSection("a", section);
      return `${place.tab}/${place.page ?? "-"}`;
    };
    expect(page("profile")).toBe("advanced/profile");
    expect(page("rules")).toBe("advanced/permissions");
    expect(page("apps")).toBe("details/apps");
    expect(page("computer")).toBe("advanced/computer");
    expect(page("routines")).toBe("details/routines");
    expect(page("helpers")).toBe("advanced/helpers");
    expect(page("pages")).toBe("advanced/pages");
    expect(page("skills")).toBe("advanced/skills");
    expect(page("usage")).toBe("advanced/notifications");
    expect(page("memory")).toBe("advanced/memory");
    expect(page("files")).toBe("details/files");
    expect(page("chats")).toBe("details/chats");
  });

  it("opens Advanced for no section or one it doesn't know", () => {
    expect(placeOfSection("a", undefined)).toEqual({ slug: "a", tab: "advanced", page: null, dialog: null });
    expect(placeOfSection("a", "nope")).toEqual({ slug: "a", tab: "advanced", page: null, dialog: null });
  });

  it("puts Apps, Chats and Files under Details, the rest under Advanced; Model is Details' own row", () => {
    expect(["apps", "chats", "files", "routines"].map((page) => tabOfPage(page as never))).toEqual(["details", "details", "details", "details"]);
    expect(placeOfSection("a", "model")).toEqual({ slug: "a", tab: "details", page: null, dialog: null });
    expect(tabOfPage("voice")).toBe("advanced");
  });
});
