import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { SidebarSearchHeader, type SidebarSearchHeaderProps } from "./SidebarSearchHeader";

const header = (extra: Partial<SidebarSearchHeaderProps> = {}) =>
  renderToStaticMarkup(
    <SidebarSearchHeader
      activeSearchResultIndex={0}
      isSearching={false}
      onClearSearch={() => undefined}
      onNew={() => undefined}
      onSearchKeyDown={() => undefined}
      onSearchQueryChange={() => undefined}
      searchInputRef={{ current: null }}
      searchQuery=""
      searchResultCount={0}
      {...extra}
    />,
  );

describe("the sidebar's search header (T3 SidebarThreadHeader, adapted for G1)", () => {
  it("is a combobox named for Bots and messages, with the New Bot button", () => {
    const html = header({ newShortcutLabel: "⌘N" });
    expect(html).toMatch(/<input[^>]*type="search"/);
    expect(html).toContain('aria-label="Search Bots and messages"');
    expect(html).toContain('role="combobox"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("aria-controls");
    expect(html).toContain('aria-label="New Bot"');
    expect(html).not.toContain("Clear search");
    expect(html).not.toMatch(/thread|project/i);
  });

  it("points at the results and the active one only while they show", () => {
    const html = header({ isSearching: true, searchQuery: "sc", searchResultCount: 3, activeSearchResultIndex: 2, resultsId: "roster-search" });
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('aria-controls="roster-search"');
    expect(html).toContain('aria-activedescendant="roster-search-2"');
    expect(html).toContain('aria-label="Clear search"');
    // A shrunk list never leaves the active descendant on a row that's gone.
    expect(header({ isSearching: true, searchQuery: "sc", searchResultCount: 2, activeSearchResultIndex: 2 })).not.toContain("aria-activedescendant");
    expect(header({ isSearching: true, searchQuery: "zz", searchResultCount: 0 })).not.toContain("aria-controls");
  });

  it("keeps T3's 3rem touch target and a size-7 button for the +", () => {
    const html = header();
    expect(html).toContain("size-[max(100%,3rem)]");
    expect(html).toContain('data-sidebar="menu-button"');
    expect(html).toMatch(/class="[^"]*relative size-7 shrink-0/);
  });

  it("leaves the + out without an onNew (a phone's token makes no Bots)", () => {
    const html = header({ onNew: undefined });
    expect(html).not.toContain('aria-label="New Bot"');
    expect(html).toContain('role="combobox"');
  });
});
