/**
 * Hidden Bots: a row of the account menu (shell design §2: the owner row's popover, the phone's
 * account sheet), once there are some. The `/bots/hidden` list is HiddenBotsPage.tsx (its own chunk).
 */
import type { BotRecord } from "@open-bots/bot-kit/bots";
import { EyeOffIcon } from "lucide-react";

import { useBotDirectory } from "../../lib/bots";
import { AccountMenuLink } from "../account/AccountPanel";

export const hiddenBots = (records: ReadonlyArray<BotRecord>) => records.filter((record) => record.state?.placement.hidden === true && record.spec !== null);

export function HiddenBotsFooter() {
  const directory = useBotDirectory();
  if (directory.status === "no-server" || directory.status === "no-control") return null;
  const count = hiddenBots(directory.records).length;
  // Shown once you've hidden one (simplify-v04 change 4); /bots/hidden stays in the palette.
  if (count === 0) return null;
  return (
    <AccountMenuLink
      detail={
        <>
          <span data-testid="hidden-bots-count">{count}</span> hidden
        </>
      }
      icon={<EyeOffIcon />}
      testId="hidden-bots-footer"
      title="Hidden Bots"
      to="/bots/hidden"
    />
  );
}
