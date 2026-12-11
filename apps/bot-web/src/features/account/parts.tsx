/**
 * The account feature's shared parts: your initials as the avatar (the owner row, the phone's home
 * bar) and Connect apps' state for the owner row (its pill, the round apps button, the amber line).
 */
import { appsNeedingYou, appsNeedingYouLine } from "@open-bots/bot-kit/connectors";
import type { CatalogApp } from "@open-bots/bot-kit/control";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { UserIcon } from "lucide-react";

import { useConnectorCatalog, useConnectorsOverview, useExecutor } from "../../lib/connectors";
import { ownerInitials, useOwnerName } from "../../lib/owner";
import { useActiveServer } from "../connection/health";
import { HealthDot } from "../connection/ui";
import { openConnectApps } from "../connectors/dialogStore";

/**
 * The mockup's `.me` circle: your initials (Settings › General › Your name), else a person mark (never the computer's),
 * with the connection as a status dot.
 * `dot: "problems"` (the desktop account row, simplify-v04 change 4): the dot only while the
 * connection isn't healthy, so a green dot doesn't sit there saying nothing.
 */
export function HostAvatar(props: { readonly size: "row" | "bar" | "lg"; readonly dot?: "always" | "problems"; readonly className?: string }) {
  const { health } = useActiveServer();
  const owner = useOwnerName();
  const dot = props.dot !== "problems" || health.state !== "connected";
  return (
    <span
      className={cn(
        "relative grid shrink-0 place-items-center rounded-full font-semibold text-muted-foreground",
        props.size === "row" && "size-6.5 border border-border bg-control text-[10.5px]",
        props.size === "bar" && "size-11 bg-surface text-[13px] shadow-float",
        props.size === "lg" && "size-10 border border-border bg-control text-[13px] max-md:size-13 max-md:text-[16px]",
        props.className,
      )}
    >
      {ownerInitials(owner.name) ?? <UserIcon aria-hidden className="size-[55%]" strokeWidth={1.75} />}
      {dot ? (
        <span className="contents" data-testid="health-dot">
          <HealthDot className={cn("absolute end-[-1px] bottom-[-1px] ring-2 ring-canvas", props.size === "row" ? "size-2" : "size-2.5")} state={health.state} />
        </span>
      ) : null}
    </span>
  );
}

/**
 * Connect apps' state for the owner row (`~/lib/connectors`): the apps a Bot uses that need you
 * now with their one line (the amber line and the plug's name), and how many are connected.
 */
export function useConnectApps(): {
  readonly needsYou: ReadonlyArray<CatalogApp>;
  readonly line: string | null;
  /** Apps connected (a signed-out one counts: it is still yours), or null while the catalog is unread. */
  readonly connected: number | null;
} {
  const executor = useExecutor();
  const catalog = useConnectorCatalog();
  const overview = useConnectorsOverview();
  const status = "value" in executor ? executor.value : null;
  if (executor.status === "no-control") return { needsYou: [], line: null, connected: null };
  if (status !== null && !status.configured) return { needsYou: [], line: null, connected: 0 };
  if (status !== null && !status.reachable) return { needsYou: [], line: null, connected: null };
  const apps = "value" in catalog ? (catalog.value?.apps ?? []) : [];
  // Apps a Bot is granted that don't work now, or are signed out (apps-v2 §2.3): flagged like the roster flags Bots that need you (C-007).
  const needsYou = appsNeedingYou(apps, "value" in overview ? (overview.value ?? null) : null);
  const connected = "value" in catalog && catalog.value ? apps.filter((app) => app.state === "connected" || app.status === "signed_out").length : null;
  return { needsYou, line: appsNeedingYouLine(needsYou), connected };
}

/** Opens Connect apps on the one app that needs you, or on the grid. */
export function openConnectAppsFor(needsYou: ReadonlyArray<Pick<CatalogApp, "id">>): void {
  openConnectApps(needsYou.length === 1 ? { kind: "detail", key: `app:${needsYou[0]!.id}` } : { kind: "grid" });
}
