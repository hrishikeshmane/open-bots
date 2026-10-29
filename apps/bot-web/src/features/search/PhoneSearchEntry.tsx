/**
 * The phone home's Search field, in its top row between your avatar and "+" (shell design §8):
 * one tap to `/bots/search`, full screen, where the keyboard opens on the field (an inline list
 * would sit under the keyboard). Desktop and tablet filter in place with the sidebar's Search
 * field instead, so this renders only on phones.
 */
import { useNavigate } from "@tanstack/react-router";
import { SearchIcon } from "lucide-react";

import type { ToolbarItemProps } from "../../app/registry/types";
import { useActiveEnvironment } from "../../connection/hooks";

export function PhoneSearchEntry({ mode }: ToolbarItemProps) {
  const navigate = useNavigate();
  const paired = useActiveEnvironment() !== null;
  if (mode !== "phone" || !paired) return null;
  return (
    <button
      aria-label="Search Bots and messages"
      className="press flex h-11 min-w-0 flex-1 items-center gap-2.5 rounded-xl bg-control px-3.5 text-start text-[15px] text-faint"
      data-testid="phone-search-entry"
      onClick={() => void navigate({ to: "/bots/search" })}
      type="button"
    >
      <SearchIcon aria-hidden="true" className="size-4.5 shrink-0 text-muted-foreground" />
      Search
    </button>
  );
}
