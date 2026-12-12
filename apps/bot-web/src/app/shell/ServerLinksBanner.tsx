import { serverLinksHomeNotice } from "@open-bots/bot-kit/readiness";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { ChevronRightIcon, ShieldAlertIcon } from "lucide-react";

import { launcherInfo, useLauncher } from "../../features/connection/launcher";

/**
 * The server's links to other machines, or guest sharing, keep turning back on (3 times in an hour,
 * or the pin fails: readiness `serverLinksHomeNotice`). A safety line goes where the person is, not
 * one tap away: on a computer or tablet above every page, as VersionSkewBanner (with a Bot, "/"
 * opens its chat, so a Home-only line reached no one); on a phone atop its home, the roster (`phone`).
 * Once is Diagnostics' and Permissions' only (QA alpha.12 P2). It opens Settings › Diagnostics.
 */
export function ServerLinksBanner(props: { readonly phone?: boolean }) {
  const line = serverLinksHomeNotice(launcherInfo(useLauncher()), Date.now());
  if (line === null) return null;
  return (
    <Link
      className={cn(
        "flex min-w-0 items-center text-destructive-foreground",
        props.phone
          ? "min-h-11 gap-2.5 rounded-xl px-2 py-1.5 text-sm active:bg-row-hover"
          : "gap-2 border-b border-destructive/30 bg-destructive/5 px-4 py-2 text-xs hover:bg-destructive/10",
      )}
      data-testid="server-links-notice"
      data-variant={props.phone ? "phone" : "strip"}
      hash="diagnostics"
      role="status"
      to="/settings"
    >
      <ShieldAlertIcon aria-hidden="true" className={cn("shrink-0", props.phone ? "size-4" : "size-3.5")} />
      <span className="min-w-0 flex-1">{line}</span>
      <ChevronRightIcon aria-hidden="true" className={cn("shrink-0 opacity-70", props.phone ? "size-4" : "size-3.5")} />
    </Link>
  );
}
