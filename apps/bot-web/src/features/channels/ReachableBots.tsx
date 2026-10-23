/**
 * "Bots you can switch to" (docs/hld/channels.md §2.4): the router's list for one surface, set here
 * only (a channel message can switch among it, never add to it). A checkbox per other saved Bot;
 * each change writes the whole list (`PUT /v1/channels/:surface { reachable }`, at most 20).
 */
import type { ChannelView } from "@open-bots/bot-kit/control";
import { Checkbox } from "@open-bots/bot-ui/components/checkbox";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useId } from "react";

import { useBotDirectory } from "../../lib/bots";
import { Row } from "../settings/rows";
import { reachableLine } from "./copy";

/** The most Bots one surface can reach (the launcher's MAX_REACHABLE). */
export const MAX_REACHABLE = 20;

/** The list after ticking or unticking one Bot (kept in the order the launcher had it; never the bound Bot). */
export function nextReachable(current: ReadonlyArray<string>, botId: string, on: boolean, bound: string | null): ReadonlyArray<string> {
  const without = current.filter((id) => id !== botId && id !== bound);
  return on && botId !== bound ? [...without, botId].slice(0, MAX_REACHABLE) : without;
}

function BotCheck(props: { readonly name: string; readonly checked: boolean; readonly disabled: boolean; readonly onChange: (on: boolean) => void; readonly botId: string }) {
  const id = useId();
  return (
    <label className={cn("flex cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-row-hover max-md:min-h-11", props.disabled && "cursor-not-allowed opacity-56 hover:bg-transparent")} htmlFor={id}>
      <Checkbox checked={props.checked} data-bot={props.botId} data-testid="channels-reachable-bot" disabled={props.disabled} id={id} onCheckedChange={(checked) => props.onChange(checked === true)} />
      <span className="min-w-0 truncate text-[13px] text-foreground max-md:text-[15px]">{props.name}</span>
    </label>
  );
}

export function ReachableRow(props: { readonly view: ChannelView; readonly disabled: boolean; readonly onChange: (reachable: ReadonlyArray<string>) => void }) {
  const { view } = props;
  const directory = useBotDirectory();
  const bound = view.bot?.botId ?? null;
  const others = directory.records.filter((record) => record.slug !== bound).map((record) => ({ id: record.slug, name: record.spec?.name ?? record.slug }));
  const current = view.reachable.map((bot) => bot.botId);
  const full = current.length >= MAX_REACHABLE;
  const description = (
    <>
      <span className="block">{reachableLine(view.surface)}</span>
      {view.active ? (
        <span className="block" data-testid="channels-active-bot">
          Talking to {view.active.name} now.
        </span>
      ) : null}
    </>
  );
  return (
    <Row description={description} testId="channels-reachable" title="Bots you can switch to">
      {others.length === 0 ? (
        <p className="text-xs text-muted-foreground/80">Make another Bot to switch between them here.</p>
      ) : (
        <div className="grid gap-0.5">
          {others.map((bot) => {
            const checked = current.includes(bot.id);
            return <BotCheck botId={bot.id} checked={checked} disabled={props.disabled || (!checked && full)} key={bot.id} name={bot.name} onChange={(on) => props.onChange(nextReachable(current, bot.id, on, bound))} />;
          })}
        </div>
      )}
    </Row>
  );
}
