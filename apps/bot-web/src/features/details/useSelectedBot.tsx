/** The Bot of the current selection, for every details section (and its loading/missing states). */
import { Skeleton } from "@open-bots/bot-ui/components/skeleton";
import { Link } from "@tanstack/react-router";

import type { ShellSelection } from "../../app/shell/selection";
import { useDetailsBot, type DetailsBotState } from "./useDetailsBot";

export function useSelectedBot(selection: ShellSelection): DetailsBotState {
  return useDetailsBot(selection.kind === "bot" ? selection.slug : "");
}

/** What a section shows before its Bot resolves: the identity block skeleton, or nothing. */
export function DetailsLoading(props: { readonly state: DetailsBotState }) {
  if (props.state.status === "loading") {
    return (
      <div aria-busy="true" className="flex flex-col gap-3 max-md:items-center" data-testid="details-loading">
        <Skeleton className="size-13 rounded-2xl max-md:size-21" />
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-3 w-44" />
      </div>
    );
  }
  if (props.state.status === "missing") return <p className="text-[13px] text-muted-foreground">This Bot isn't on this server.</p>;
  if (props.state.status === "invalid") {
    return (
      <div className="grid gap-1.5 text-[13px] max-md:text-[15px]" data-testid="details-invalid">
        <p className="font-medium text-strong">This Bot's bot.json is invalid</p>
        <p className="font-mono text-[11.5px] break-words text-muted-foreground max-md:text-[12.5px]">{props.state.problem.replace(/^bot\.json is invalid: /, "")}</p>
        {props.state.slug !== "" ? (
          <Link className="w-fit text-strong underline decoration-border underline-offset-2 max-md:inline-flex max-md:min-h-11 max-md:items-center" params={{ slug: props.state.slug }} to="/bots/$slug/edit">
            Repair it in Edit
          </Link>
        ) : null}
      </div>
    );
  }
  if (props.state.status === "no-server") return <p className="text-[13px] text-muted-foreground">Connect a server to see this Bot.</p>;
  if (props.state.status === "unpaired") return <p className="text-[13px] text-muted-foreground">Pair with this server's launcher to see this Bot's details.</p>;
  return null;
}
