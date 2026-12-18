/**
 * "Delete a Bot you don't use": the one way to what a refusal for room asks (the lock-down screen,
 * and a create refused with `bots_limit` or `sandbox_limit`). It opens the Delete dialog of the Bot
 * used least recently (bot-kit `leastUsedBot`: never the primary Bot), in its panel over its chat;
 * the dialog names the Bot and asks first. Only a Bot the server knows has a chat to open.
 */
import { isCreateRefusalCode, leastUsedBot } from "@open-bots/bot-kit/bots";
import { activityAt } from "@open-bots/bot-kit/roster";
import { Button } from "@open-bots/bot-ui/components/button";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link, useNavigate } from "@tanstack/react-router";
import type { MouseEvent } from "react";
import { botPath } from "../../app/shell/selection";
import { primarySlugOf, useBotDirectory } from "../../lib/bots";
import { PHONE_TAP } from "../connection/ui";
import { requestPanelPlace } from "../details/panelNav";

/** The Bot the link opens while `wanted`, or null (not wanted, or no Bot but the primary one). */
export function useBotToDelete(wanted: boolean): string | null {
  const directory = useBotDirectory();
  if (!wanted) return null;
  const deletable = directory.records.filter((record) => record.project !== null);
  return leastUsedBot(
    deletable.map((record) => ({ slug: record.slug, usedAt: activityAt(record.homeThread) })),
    primarySlugOf(directory.records),
  );
}

/**
 * `button`: the screen's one way on (the lock-down screen: nothing else there acts), so its one
 * primary, the pill. `link`: under a refusal that sits beside its own primary (Create), underlined
 * so it reads as something to press, never as a footnote.
 */
export function DeleteUnusedBotLink(props: { readonly slug: string; readonly testId: string; readonly className?: string | undefined; readonly look?: "link" | "button" }) {
  const navigate = useNavigate();
  const { slug } = props;
  const to = botPath(slug);
  const onClick = (event: MouseEvent) => {
    // The panel opens for a Bot whose chat is on screen: the chat first, then the ask.
    event.preventDefault();
    void navigate({ to }).then(() => requestPanelPlace({ slug, tab: "advanced", page: null, dialog: "delete" }));
  };
  if (props.look === "button") {
    return (
      <Button className={cn(PHONE_TAP, props.className)} data-testid={props.testId} onClick={onClick} render={<Link to={to} />} size="lg">
        Delete a Bot you don't use
      </Button>
    );
  }
  return (
    <Link
      className={cn(
        "rounded-md px-1 text-13 text-muted-foreground underline decoration-muted-foreground/48 underline-offset-4 outline-none hover:text-foreground hover:decoration-current focus-visible:ring-2 focus-visible:ring-ring max-md:text-14 touch:min-h-11 touch:inline-flex touch:items-center",
        props.className,
      )}
      data-testid={props.testId}
      onClick={onClick}
      to={to}
    >
      Delete a Bot you don't use
    </Link>
  );
}

/** Under a create the launcher refused for room: the same link, chosen by the refusal's code; nothing for any other failure. */
export function RoomRefusalLink(props: { readonly code: string | null | undefined; readonly className?: string | undefined }) {
  const slug = useBotToDelete(isCreateRefusalCode(props.code));
  return slug === null ? null : <DeleteUnusedBotLink className={props.className} slug={slug} testId="create-refused-delete" />;
}
