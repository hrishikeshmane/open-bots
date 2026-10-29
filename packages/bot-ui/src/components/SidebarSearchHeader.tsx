// Adapted from T3 Code apps/web/src/components/sidebar/SidebarThreadHeader.tsx @ 9e09926d97 (see
// ../../SYNC.md). The search field and its trailing "+" as upstream: an inline SidebarInput
// type="search" as a combobox over the results listbox (aria-controls, aria-activedescendant
// only while the active result exists), a clear X, and SidebarHeaderIconButton (a size-7 button
// with a 3rem touch target and a top tooltip). Ours: the words are OpenBots' (shell design §1:
// "Search Bots and messages", "Clear search", "New Bot"), the "+" is a PlusIcon, and the project
// scope, "Add project" and the Shift+click hint are gone (Bots have no projects). The result ids
// take a prefix so two headers can't collide, and the "+" can carry a test id or be left out
// (no `onNew`: a phone's token makes no Bots).
import { PlusIcon, SearchIcon, XIcon } from "lucide-react";
import {
  type ComponentProps,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type RefObject,
} from "react";

import { cn } from "../lib/utils";
import { Button } from "./button";
import { SidebarInput, SidebarMenuButton } from "./sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "./tooltip";

export interface SidebarSearchHeaderProps {
  searchFieldRef?: RefObject<HTMLDivElement | null>;
  /** Absent: no "+" at all. */
  onNew?: ((event: ReactMouseEvent) => void) | undefined;
  newDisabled?: boolean;
  newLabel?: string;
  newShortcutLabel?: string | null | undefined;
  newTestId?: string;
  searchInputRef: RefObject<HTMLInputElement | null>;
  searchQuery: string;
  onSearchQueryChange: (value: string) => void;
  onSearchKeyDown: (event: ReactKeyboardEvent<HTMLInputElement>) => void;
  isSearching: boolean;
  searchResultCount: number;
  activeSearchResultIndex: number;
  onClearSearch: () => void;
  /** The results listbox's id; each option is `${id}-${index}`. */
  resultsId?: string;
  searchLabel?: string;
}

export function SidebarSearchHeader({
  searchFieldRef,
  onNew,
  newDisabled = false,
  newLabel = "New Bot",
  newShortcutLabel,
  newTestId,
  searchInputRef,
  searchQuery,
  onSearchQueryChange,
  onSearchKeyDown,
  isSearching,
  searchResultCount,
  activeSearchResultIndex,
  onClearSearch,
  resultsId = "sidebar-search-results",
  searchLabel = "Search Bots and messages",
}: SidebarSearchHeaderProps) {
  const resultsVisible = isSearching && searchResultCount > 0;
  // Shrinking results can remove the active option; never leave aria-activedescendant pointing at it.
  const activeResultExists = resultsVisible && activeSearchResultIndex < searchResultCount;
  const newTooltip = newShortcutLabel ? `${newLabel} (${newShortcutLabel})` : newLabel;

  return (
    <div className="flex items-center gap-1">
      <div
        ref={searchFieldRef}
        className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-sm font-medium text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-within:bg-sidebar-row-hover focus-within:text-sidebar-foreground focus-within:ring-1 focus-within:ring-inset focus-within:ring-ring/70"
      >
        <SearchIcon className="size-4 shrink-0 text-(--sidebar-icon-color)" />
        <SidebarInput
          ref={searchInputRef}
          nativeInput
          type="search"
          value={searchQuery}
          onChange={(event) => onSearchQueryChange(event.currentTarget.value)}
          onKeyDown={onSearchKeyDown}
          placeholder="Search"
          aria-label={searchLabel}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={resultsVisible}
          aria-controls={resultsVisible ? resultsId : undefined}
          aria-activedescendant={activeResultExists ? `${resultsId}-${activeSearchResultIndex}` : undefined}
          className="min-w-0 flex-1"
        />
        {isSearching ? (
          <Button
            type="button"
            size="icon-micro"
            variant="ghost-muted"
            className="shrink-0"
            aria-label="Clear search"
            onClick={() => {
              onClearSearch();
              searchInputRef.current?.focus();
            }}
          >
            <XIcon className="size-3" />
          </Button>
        ) : null}
      </div>
      {onNew === undefined ? null : (
        <div className="flex shrink-0 items-center">
          <SidebarHeaderIconButton
            label={newLabel}
            tooltip={newTooltip}
            disabled={newDisabled}
            onClick={onNew}
            {...(newTestId ? { "data-testid": newTestId } : {})}
          >
            <PlusIcon />
          </SidebarHeaderIconButton>
        </div>
      )}
    </div>
  );
}

export function SidebarHeaderIconButton({
  label,
  tooltip = label,
  className,
  children,
  ...rest
}: {
  label: string;
  tooltip?: ReactNode;
  className?: string | undefined;
  children?: ReactNode;
} & Omit<ComponentProps<typeof SidebarMenuButton>, "children" | "className" | "isActive" | "aria-label">) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <SidebarMenuButton
            size="icon"
            type="button"
            aria-label={label}
            {...rest}
            className={cn("relative size-7 shrink-0", className)}
          />
        }
      >
        {children}
        <span
          aria-hidden
          className="pointer-events-none absolute left-1/2 top-1/2 size-[max(100%,3rem)] -translate-1/2 pointer-fine:hidden"
        />
      </TooltipTrigger>
      <TooltipPopup side="top">{tooltip}</TooltipPopup>
    </Tooltip>
  );
}
