/**
 * The Bot's identity (mockup `.ident`): avatar, name, "role · model", description, and what it can
 * do. Bot settings › Profile shows it to a phone's token (editing is the computer's): left-aligned
 * with a 52px avatar on a wide screen, centered with an 84px one on a phone.
 */
import { chatSafetyLine } from "@open-bots/bot-kit/chat";
import { RUNTIME_MODES } from "@open-bots/t3-adapter";
import { BotAvatar } from "@open-bots/bot-ui/avatar/BotAvatar";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { ShieldCheckIcon, TriangleAlertIcon } from "lucide-react";

import type { DetailsSectionProps } from "../../app/registry/types";
import { useShell } from "../../app/shell/ShellContext";
import { useServerInfo } from "../../connection/hooks";
import { useBotAccess } from "../../lib/connectors";
import { setPanelPlace } from "./panelNav";
import { useBotRules } from "../../lib/savedRules";
import { DetailsLoading, useSelectedBot } from "./useSelectedBot";
import { modelLabel } from "./useDetailsBot";
import { useBotPermissionLevel } from "../../lib/permissions";

export function IdentitySection(props: DetailsSectionProps) {
  const state = useSelectedBot(props.selection);
  const shell = useShell();
  const info = useServerInfo(state.status === "ready" ? state.bot.environmentId : null);
  const access = useBotAccess(state.status === "ready" ? state.bot.slug : null);
  const rules = useBotRules(state.status === "ready" ? state.bot.slug : null);
  const activeRules = rules.view?.status === "ok" ? rules.view.rules.filter((rule) => rule.suspended === null).length : 0;
  const level = useBotPermissionLevel(state.status === "ready" ? state.bot.slug : null);
  const line = chatSafetyLine({ runtimeMode: RUNTIME_MODES.supervised, bot: true, access: access ?? null, rules: activeRules, level });
  if (state.status !== "ready") return <DetailsLoading state={state} />;
  const { bot } = state;
  const phone = shell.mode === "phone";
  const model = modelLabel(info, bot.model);
  const sub = [bot.role, model].filter(Boolean).join(" · ");
  return (
    <div className="group/ident relative flex flex-col gap-3 px-3 sm:px-4 max-md:items-center max-md:gap-2.5 max-md:text-center" data-testid="details-identity">
      <BotAvatar color={bot.color} label={bot.name} shape={bot.shape} size={phone ? 84 : 52} />
      {/* w-full: under the phone sheet's items-center a shrink-wrapped block clips on both sides (QA-038). */}
      <div className="w-full min-w-0">
        {/* The name identifies the Bot: it wraps (two lines here, three in the sheet), never cut silently (QA-041). */}
        <div
          className="line-clamp-2 text-base font-semibold [overflow-wrap:anywhere] text-foreground max-md:line-clamp-3 max-md:text-xl"
          data-testid="details-name"
          title={bot.name}
        >
          {bot.name}
        </div>
        {sub ? (
          <div
            className="mt-0.5 truncate text-xs text-muted-foreground max-md:text-sm"
            data-testid="details-sub"
            title={bot.model ? `${sub} (${bot.model.instanceId} · ${bot.model.model})` : sub}
          >
            {sub}
          </div>
        ) : null}
      </div>
      {/* Long URLs and email addresses break anywhere instead of running out of the pane. */}
      {bot.description ? <p className="w-full text-sm leading-relaxed [overflow-wrap:anywhere] text-muted-foreground">{bot.description}</p> : null}
      {/* What it can do, at the top (simplify §6 rows 5 and 6, QA v0.4 B12): the chat header's line
          ("Asks first · 1 rule · Gmail"), then what it can reach from the launcher's grant (research 16
          §6 #4). A tap opens its Rules while it has some, else its Apps. */}
      <button
        className={cn(
          "-mx-1 flex w-[calc(100%+0.5rem)] items-start gap-1.5 rounded-md px-1 py-0.5 text-start text-xs leading-normal transition-colors hover:bg-row-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none max-md:min-h-11 max-md:items-center max-md:justify-center max-md:text-center max-md:text-sm",
          line.tone === "default" ? "text-muted-foreground hover:text-foreground" : "text-warning-foreground",
        )}
        data-opens={line.opens ?? undefined}
        data-testid="details-what"
        // Inside the Bot's panel already: its Saved rules or Apps page replaces this one.
        onClick={() => setPanelPlace(line.opens === "rules" ? { slug: bot.slug, tab: "advanced", page: "rules", dialog: null } : { slug: bot.slug, tab: "details", page: "apps", dialog: null })}
        title={line.description}
        type="button"
      >
        {line.tone === "default" ? <ShieldCheckIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 max-md:mt-0" /> : <TriangleAlertIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 max-md:mt-0" />}
        <span className="min-w-0 [overflow-wrap:anywhere]">
          <span className="block font-medium text-foreground" data-asks-first={line.asksFirst ? "" : undefined} data-testid="details-asks-first">
            {[line.mode, line.rules].filter(Boolean).join(" · ")}
          </span>
          {access ? (
            <span className="block" data-state={access.state} data-testid="details-access">
              {access.line}
            </span>
          ) : null}
        </span>
      </button>
    </div>
  );
}
