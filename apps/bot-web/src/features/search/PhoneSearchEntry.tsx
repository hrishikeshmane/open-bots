/**
 * The phone home's search field, under the home bar: one tap to `/bots/search`, where the
 * keyboard opens on the field (the home bar's magnifier stays the ⌘K palette). Desktop and
 * tablet search from the brand row's button and ⌘K instead, so this renders only on phones.
 */
import { useNavigate } from "@tanstack/react-router";
import { SearchIcon } from "lucide-react";

import { useShell } from "../../app/shell/ShellContext";
import { useActiveEnvironment } from "../../connection/hooks";

export function PhoneSearchEntry() {
  const { mode } = useShell();
  const navigate = useNavigate();
  const paired = useActiveEnvironment() !== null;
  if (mode !== "phone" || !paired) return null;
  return (
    <div className="px-4 pt-1">
      <button
        className="press flex h-11 w-full items-center gap-2.5 rounded-xl bg-control px-3.5 text-start text-[15px] text-faint"
        data-testid="phone-search-entry"
        onClick={() => void navigate({ to: "/bots/search" })}
        type="button"
      >
        <SearchIcon aria-hidden="true" className="size-4.5 shrink-0 text-muted-foreground" />
        Search Bots and messages
      </button>
    </div>
  );
}
