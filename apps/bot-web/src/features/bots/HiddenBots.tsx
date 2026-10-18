/**
 * Hidden Bots: the sidebar footer row (desktop/tablet; the account sheet on phones, as in the
 * mockup's "Hidden Bots 2 ›"). The `/bots/hidden` list is HiddenBotsPage.tsx (its own chunk).
 */
import type { BotRecord } from "@open-bots/bot-kit/bots";
import { Link } from "@tanstack/react-router";
import { ChevronRightIcon, EyeOffIcon } from "lucide-react";

import { useBotDirectory } from "../../lib/bots";

export const hiddenBots = (records: ReadonlyArray<BotRecord>) => records.filter((record) => record.state?.placement.hidden === true && record.spec !== null);

export function HiddenBotsFooter() {
  const directory = useBotDirectory();
  if (directory.status === "no-server" || directory.status === "no-control") return null;
  const count = hiddenBots(directory.records).length;
  // Shown once you've hidden one (simplify-v04 change 4); /bots/hidden stays in the palette.
  if (count === 0) return null;
  return (
    <Link
      className="flex min-w-0 items-center gap-2.5 rounded-[10px] px-2.5 py-1.75 text-[13px] text-muted-foreground hover:bg-row-hover hover:text-foreground max-md:min-h-11 max-md:text-[15px]"
      data-testid="hidden-bots-footer"
      to="/bots/hidden"
    >
      <EyeOffIcon className="size-4" />
      Hidden Bots
      <span className="ms-auto flex items-center gap-1 text-faint">
        <span data-testid="hidden-bots-count">{count}</span>
        <ChevronRightIcon className="size-3" />
      </span>
    </Link>
  );
}
