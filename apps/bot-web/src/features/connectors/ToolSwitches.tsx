/**
 * An app's tools as on/off switches, grouped by class (bot-kit `toolSwitches`): on an app's page
 * they turn a tool off for every Bot, on a Bot's apps for that Bot. An off tool is never listed
 * to the Bot (connectors-mcp `--overrides` deny rules). Folded until opened.
 */
import { CLASS_LABEL, type ToolLock, type toolSwitches } from "@open-bots/bot-kit/connectors";
import type { CatalogTool } from "@open-bots/bot-kit/control";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@open-bots/bot-ui/components/collapsible";
import { Switch } from "@open-bots/bot-ui/components/switch";
import { ChevronRightIcon } from "lucide-react";

import { SWITCH_HIT } from "./parts";

/** Sentence case for an action's title ("users.messages.send" → "Users messages send"). */
export const sentence = (value: string) => {
  const text = value.replace(/[._]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").trim().toLowerCase();
  return text.length === 0 ? value : text[0]!.toUpperCase() + text.slice(1);
};

export const toolTitle = (tool: CatalogTool) => sentence(tool.title || tool.appTool);

const LOCK_LINE: Readonly<Record<ToolLock, string>> = {
  class: "Turn its kind on above first.",
  "every-bot": "Off for every Bot, on the app's page.",
};

export function ToolSwitches(props: {
  readonly groups: ReturnType<typeof toolSwitches>;
  readonly appName: string;
  readonly disabled?: boolean;
  readonly onToggle: (appTool: string, on: boolean) => void;
}) {
  const rows = props.groups.flatMap((group) => group.tools);
  if (rows.length === 0) return null;
  const on = rows.filter((row) => row.on).length;
  return (
    <Collapsible>
      <CollapsibleTrigger className="group/tools inline-flex items-center gap-1 px-1 text-xs touch:min-h-11 text-muted-foreground hover:text-foreground" data-testid="tool-switches-toggle">
        <ChevronRightIcon className="size-3.5 transition-transform group-data-[panel-open]/tools:rotate-90 motion-reduce:transition-none" /> Tools: {on} of {rows.length} on
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <div className="mt-2 grid gap-3" data-testid="tool-switches">
          {props.groups.map((group) => (
            <div className="grid gap-0.5" data-class={group.cls} key={group.cls}>
              <p className="px-2 text-xs font-medium text-foreground">{CLASS_LABEL[group.cls]}</p>
              <ul className="grid gap-0.5">
                {group.tools.map((row) => {
                  const title = toolTitle(row.tool);
                  return (
                    <li key={row.tool.appTool}>
                      <label className="flex min-h-9 min-w-0 items-center gap-3 rounded-lg px-2 py-1 hover:bg-row-hover" data-on={row.on} data-testid="tool-switch" data-tool={row.tool.appTool}>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-13 text-foreground" title={row.tool.appTool}>
                            {title}
                          </span>
                          {row.lock === null ? null : <span className="block text-11.5 text-faint">{LOCK_LINE[row.lock]}</span>}
                        </span>
                        <Switch
                          aria-label={`${title} in ${props.appName}`}
                          checked={row.on}
                          className={SWITCH_HIT}
                          disabled={props.disabled === true || row.lock !== null}
                          onCheckedChange={(checked) => props.onToggle(row.tool.appTool, checked)}
                          size="sm"
                        />
                      </label>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}
