/**
 * The phone home's Search field, in its top row between your avatar and "+" (shell design §8):
 * one tap to `/bots/search`, full screen, where the keyboard opens on the field (an inline list
 * would sit under the keyboard). Desktop and tablet filter in place with the sidebar's Search
 * field instead, so this renders only on phones.
 *
 * iOS opens the keyboard only for a focus made inside the tap, and the search page mounts after
 * it: a stand-in field takes the focus during the tap and the page's field takes it over (focus
 * moving from field to field keeps the keyboard up), so one tap is enough. Android opens the
 * keyboard for the page's own focus; the stand-in does no harm there.
 */
import { useNavigate } from "@tanstack/react-router";
import { SearchIcon } from "lucide-react";

import type { ToolbarItemProps } from "../../app/registry/types";
import { useActiveEnvironment } from "../../connection/hooks";

function holdKeyboard() {
  const stand = document.createElement("input");
  stand.type = "search";
  stand.enterKeyHint = "search";
  stand.tabIndex = -1;
  stand.setAttribute("aria-hidden", "true");
  // 16px: iOS doesn't zoom into it. Fixed at the top: focusing it pans nothing.
  stand.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;font-size:16px;pointer-events:none";
  document.body.append(stand);
  stand.focus({ preventScroll: true });
  stand.addEventListener("blur", () => stand.remove(), { once: true });
  // The page's field never took over (it didn't mount): let the keyboard go.
  window.setTimeout(() => stand.remove(), 1000);
}

export function PhoneSearchEntry({ mode }: ToolbarItemProps) {
  const navigate = useNavigate();
  const paired = useActiveEnvironment() !== null;
  if (mode !== "phone" || !paired) return null;
  return (
    <button
      aria-label="Search Bots and messages"
      className="press flex h-11 min-w-0 flex-1 items-center gap-2.5 rounded-xl bg-control px-3.5 text-start text-[15px] text-faint"
      data-testid="phone-search-entry"
      onClick={() => {
        holdKeyboard();
        void navigate({ to: "/bots/search" });
      }}
      type="button"
    >
      <SearchIcon aria-hidden="true" className="size-4.5 shrink-0 text-muted-foreground" />
      Search
    </button>
  );
}
