/** The Bot of the current selection, for every details section (and its loading/missing states). */
import { Button } from "@open-bots/bot-ui/components/button";
import { Skeleton } from "@open-bots/bot-ui/components/skeleton";

import type { ShellSelection } from "../../app/shell/selection";
import { useActiveEnvironment } from "../../connection/hooks";
import { retryBotJsons } from "../../lib/bots";
import { CONNECT_THIS_BROWSER } from "../connection/ui";
import { setPanelPlace } from "./panelNav";
import { UNREADABLE_LINE, useDetailsBot, type DetailsBotState } from "./useDetailsBot";

export function useSelectedBot(selection: ShellSelection): DetailsBotState {
  return useDetailsBot(selection.kind === "bot" ? selection.slug : "");
}

/** What a section shows before its Bot resolves: the identity block skeleton, or nothing. */
export function DetailsLoading(props: { readonly state: DetailsBotState }) {
  if (props.state.status === "loading") {
    return (
      <div aria-busy="true" className="flex flex-col gap-3 px-3 sm:px-4 max-md:items-center" data-testid="details-loading">
        <Skeleton className="size-13 rounded-2xl max-md:size-21" />
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-3 w-44" />
      </div>
    );
  }
  if (props.state.status === "missing") return <p className="px-3 text-sm text-muted-foreground sm:px-4">This Bot isn't on this server.</p>;
  if (props.state.status === "unreadable") {
    return (
      <div className="grid justify-items-start gap-2 px-3 text-sm text-muted-foreground sm:px-4" data-testid="details-unreadable">
        <p>{UNREADABLE_LINE}</p>
        <RetryBotRead />
      </div>
    );
  }
  if (props.state.status === "invalid") {
    return (
      <div className="grid gap-1.5 px-3 text-sm sm:px-4" data-testid="details-invalid">
        <p className="font-medium text-foreground">This Bot's setup file can't be read</p>
        <p className="font-mono text-xs break-words text-muted-foreground">{props.state.problem.replace(/^bot\.json is invalid: /, "")}</p>
        {props.state.slug !== "" ? (
          <button
            className="w-fit text-start text-foreground underline decoration-border underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring touch:inline-flex touch:min-h-11 touch:items-center"
            data-testid="details-repair"
            onClick={() => setPanelPlace({ slug: props.state.status === "invalid" ? props.state.slug : "", tab: "advanced", page: "profile", dialog: null })}
            type="button"
          >
            Repair it in Profile
          </button>
        ) : null}
      </div>
    );
  }
  if (props.state.status === "no-server") return <p className="px-3 text-sm text-muted-foreground sm:px-4">{CONNECT_THIS_BROWSER} to see this Bot.</p>;
  if (props.state.status === "unpaired") return <p className="px-3 text-sm text-muted-foreground sm:px-4">Connect this browser again to see this Bot's details.</p>;
  return null;
}

/** Reads every bot.json that failed again now (they are also retried by themselves, up to every 30 s). */
export function RetryBotRead(props: { readonly className?: string }) {
  const environmentId = useActiveEnvironment()?.environmentId ?? null;
  return (
    <Button className={props.className} data-testid="bot-read-retry" disabled={environmentId === null} onClick={() => environmentId !== null && retryBotJsons(environmentId)} size="sm" variant="outline">
      Retry
    </Button>
  );
}
