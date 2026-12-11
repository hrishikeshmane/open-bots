// Adapted from T3 Code apps/web/src/components/settings/SettingsSidebarNav.tsx (see ../../SYNC.md).
// The layout and keyboard of upstream's nav: a search field over the groups, typing swaps the groups
// for a results listbox (arrows move, Return opens, Escape clears the field before anything else),
// "No settings found", and each group's heading kept outside the group it names. The index, routes,
// prefetch, sign-in footer and compact rail are the caller's (OpenBots' own pages and rows), so they
// come in as props; an item may carry a status (an amber dot and one line under its label).
import { SearchIcon, XIcon } from "lucide-react";
import { useRef, useState, type ComponentType, type KeyboardEvent, type ReactElement, type ReactNode } from "react";

import { cn } from "../lib/utils";

export interface SettingsNavItem {
  readonly id: string;
  readonly title: string;
  readonly icon: ComponentType<{ readonly className?: string; readonly strokeWidth?: number }>;
  /** A state the owner can fix ("Not allowed here"): an amber dot at the end and this line under the label. */
  readonly status?: string | null;
}

export interface SettingsNavGroup {
  readonly id: string;
  /** Null: no heading (a list of one group). */
  readonly heading: string | null;
  readonly items: ReadonlyArray<SettingsNavItem>;
}

export interface SettingsNavResult {
  readonly id: string;
  readonly title: string;
  /** The page it is on, in faint under the title. */
  readonly description: string;
}

/** What every item link carries; the caller adds where it goes. */
export interface SettingsNavLinkProps {
  readonly className: string;
  readonly children: ReactNode;
  readonly "aria-current": "page" | undefined;
  readonly "data-current": true | undefined;
  readonly "data-section": string;
  readonly "data-testid": string;
}

export interface SettingsNavSearch {
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  readonly results: ReadonlyArray<SettingsNavResult>;
  readonly onPick: (result: SettingsNavResult) => void;
  readonly placeholder?: string;
}

/** The status mark: an 8px amber dot (the nav item's end, a phone chip). */
export function SettingsNavStatusDot(props: { readonly className?: string }) {
  return <span aria-hidden className={cn("size-2 shrink-0 rounded-full bg-warning", props.className)} data-testid="settings-nav-status-dot" />;
}

const ITEM = "flex min-h-[34px] items-center gap-2.5 rounded-[10px] px-2.5 py-1.5 text-[14px] outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function SettingsSidebarNav(props: {
  readonly label: string;
  readonly groups: ReadonlyArray<SettingsNavGroup>;
  readonly current: string;
  readonly link: (id: string, link: SettingsNavLinkProps) => ReactElement;
  readonly search?: SettingsNavSearch;
  readonly testIds: { readonly nav: string; readonly item: string };
}) {
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [activeResultIndex, setActiveResultIndex] = useState(0);
  const search = props.search;
  const results = search?.results ?? [];
  const isSearching = (search?.query.trim().length ?? 0) > 0;
  const hasResults = results.length > 0;
  const active = Math.min(activeResultIndex, Math.max(results.length - 1, 0));

  const pick = (result: SettingsNavResult) => {
    search?.onQueryChange("");
    setActiveResultIndex(0);
    search?.onPick(result);
  };

  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    // Escape clears the field first; with nothing typed it closes the dialog (it bubbles on).
    if (event.key === "Escape" && search && (search.query || event.repeat)) {
      event.preventDefault();
      event.stopPropagation();
      search.onQueryChange("");
      setActiveResultIndex(0);
      return;
    }
    if (results.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveResultIndex((active + 1) % results.length);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveResultIndex((active - 1 + results.length) % results.length);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const result = results[active];
      if (result) pick(result);
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-3" data-testid={props.testIds.nav}>
      {search ? (
        <div className="flex h-[34px] shrink-0 items-center gap-2 rounded-full bg-pill px-3 text-[13px] text-muted-foreground focus-within:ring-2 focus-within:ring-ring">
          <SearchIcon aria-hidden className="size-4 shrink-0" strokeWidth={1.75} />
          <input
            aria-activedescendant={isSearching && results[active] ? `settings-search-result-${results[active].id}` : undefined}
            aria-autocomplete="list"
            aria-controls={isSearching && hasResults ? "settings-search-results" : undefined}
            aria-expanded={isSearching && hasResults}
            aria-label="Search settings"
            className="h-full min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground"
            data-testid="settings-search"
            onChange={(event) => {
              search.onQueryChange(event.currentTarget.value);
              setActiveResultIndex(0);
            }}
            onKeyDown={handleSearchKeyDown}
            placeholder={search.placeholder ?? "Search settings"}
            ref={searchInputRef}
            role="combobox"
            type="text"
            value={search.query}
          />
          {isSearching ? (
            <button
              aria-label="Clear settings search"
              className="-me-1 grid size-6 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-pill-hover hover:text-foreground"
              onClick={() => {
                search.onQueryChange("");
                setActiveResultIndex(0);
                searchInputRef.current?.focus();
              }}
              type="button"
            >
              <XIcon aria-hidden className="size-3.5" />
            </button>
          ) : null}
        </div>
      ) : null}
      {isSearching && !hasResults ? (
        <p className="px-2.5 py-1 text-[13px] text-muted-foreground" data-testid="settings-search-empty" role="status">
          No settings found
        </p>
      ) : null}
      {isSearching ? (
        hasResults ? (
          <div aria-label="Settings search results" className="grid gap-0.5" data-testid="settings-search-results" id="settings-search-results" role="listbox">
            {results.map((result, index) => (
              <button
                aria-selected={index === active}
                className={cn("flex min-h-11 w-full min-w-0 flex-col justify-center rounded-[10px] px-2.5 py-1.5 text-start outline-none", index === active ? "bg-control dark:bg-row-active" : "hover:bg-row-hover")}
                data-result={result.id}
                data-testid="settings-search-result"
                id={`settings-search-result-${result.id}`}
                key={result.id}
                onClick={() => pick(result)}
                onMouseMove={() => setActiveResultIndex(index)}
                role="option"
                tabIndex={-1}
                type="button"
              >
                <span className="truncate text-[14px] text-foreground">{result.title}</span>
                <span className="truncate text-[12px] text-faint">{result.description}</span>
              </button>
            ))}
          </div>
        ) : null
      ) : (
        <div className="flex flex-col gap-4">
          {props.groups.map((group, index) => (
            <div className="flex flex-col gap-0.5" key={group.id}>
              {group.heading === null ? null : (
                <h3 className="px-2.5 pb-1 text-[12px] font-medium text-muted-foreground" id={`settings-nav-group-${index}`}>
                  {group.heading}
                </h3>
              )}
              {/* The heading stays outside the group it names so NVDA does not read the name twice. */}
              <div aria-labelledby={group.heading === null ? undefined : `settings-nav-group-${index}`} className="grid grid-cols-[minmax(0,1fr)] gap-0.5" role="group">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const isActive = item.id === props.current;
                  return props.link(item.id, {
                    "aria-current": isActive ? "page" : undefined,
                    "data-current": isActive || undefined,
                    "data-section": item.id,
                    "data-testid": props.testIds.item,
                    className: cn(ITEM, isActive ? "bg-control text-strong dark:bg-row-active" : "text-foreground hover:bg-row-hover"),
                    children: (
                      <>
                        <Icon aria-hidden className={cn("size-4 shrink-0 self-start mt-0.5", isActive ? "text-strong" : "text-muted-foreground")} strokeWidth={1.75} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate">{item.title}</span>
                          {item.status ? (
                            <span className="block truncate text-[12px] text-warning-foreground" data-testid="settings-nav-status">
                              {item.status}
                            </span>
                          ) : null}
                        </span>
                        {item.status ? <SettingsNavStatusDot className="self-start mt-1.5" /> : null}
                      </>
                    ),
                  });
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
