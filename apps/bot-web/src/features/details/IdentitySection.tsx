/**
 * The Bot's identity (mockup `.ident`): avatar, name, "role · model", description. Desktop and
 * tablet left-aligned with a 52px avatar; the phone sheet centers it with an 84px avatar.
 */
import { chatSafetyLine } from "@open-bots/bot-kit/chat";
import { RUNTIME_MODES } from "@open-bots/t3-adapter";
import { BotAvatar } from "@open-bots/bot-ui/avatar/BotAvatar";
import { Button } from "@open-bots/bot-ui/components/button";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link, useRouter } from "@tanstack/react-router";
import { PencilIcon, ShieldCheckIcon, TriangleAlertIcon } from "lucide-react";

import type { DetailsSectionProps } from "../../app/registry/types";
import { useShell } from "../../app/shell/ShellContext";
import { useServerInfo } from "../../connection/hooks";
import { revealDetailsSection, useBotAccess } from "../../lib/connectors";
import { useBotRules } from "../../lib/savedRules";
import { DetailsLoading, useSelectedBot } from "./useSelectedBot";
import { modelLabel } from "./useDetailsBot";

const EDIT_ROUTE = "/bots/$slug/edit";

export function IdentitySection(props: DetailsSectionProps) {
  const state = useSelectedBot(props.selection);
  const shell = useShell();
  const info = useServerInfo(state.status === "ready" ? state.bot.environmentId : null);
  // F2's edit page; hidden until the lifecycle feature registers it.
  const canEdit = EDIT_ROUTE in useRouter().routesByPath;
  const access = useBotAccess(state.status === "ready" ? state.bot.slug : null);
  const rules = useBotRules(state.status === "ready" ? state.bot.slug : null);
  const activeRules = rules.view?.status === "ok" ? rules.view.rules.filter((rule) => rule.suspended === null).length : 0;
  const line = chatSafetyLine({ runtimeMode: RUNTIME_MODES.supervised, bot: true, access: access ?? null, rules: activeRules });
  if (state.status !== "ready") return <DetailsLoading state={state} />;
  const { bot } = state;
  const phone = shell.mode === "phone";
  const model = modelLabel(info, bot.model);
  const sub = [bot.role, model].filter(Boolean).join(" · ");
  return (
    <div className="group/ident relative flex flex-col gap-3 max-md:items-center max-md:gap-2.5 max-md:text-center" data-testid="details-identity">
      <BotAvatar color={bot.color} label={bot.name} shape={bot.shape} size={phone ? 84 : 52} />
      {/* w-full: under the phone sheet's items-center a shrink-wrapped block clips on both sides (QA-038). */}
      <div className="w-full min-w-0">
        {/* The name identifies the Bot: it wraps (two lines here, three in the sheet), never cut silently (QA-041). */}
        <div
          className="line-clamp-2 text-base font-semibold tracking-[-0.01em] [overflow-wrap:anywhere] text-strong max-md:line-clamp-3 max-md:text-xl"
          data-testid="details-name"
          title={bot.name}
        >
          {bot.name}
        </div>
        {sub ? (
          <div
            className="mt-0.5 truncate text-[12.5px] text-muted-foreground max-md:text-sm"
            data-testid="details-sub"
            title={bot.model ? `${sub} (${bot.model.instanceId} · ${bot.model.model})` : sub}
          >
            {sub}
          </div>
        ) : null}
      </div>
      {/* Long URLs and email addresses break anywhere instead of running out of the pane. */}
      {bot.description ? <p className="w-full text-[13px] leading-[1.55] [overflow-wrap:anywhere] text-muted-foreground max-md:text-[15px]">{bot.description}</p> : null}
      {/* What it can do, at the top (simplify §6 rows 5 and 6, QA v0.4 B12): the chat header's line
          ("Asks first · 1 rule · Gmail"), then what it can reach from the launcher's grant (research 16
          §6 #4). A tap opens its Rules while it has some, else its Apps. */}
      <button
        className={cn(
          "-mx-1 flex w-[calc(100%+0.5rem)] items-start gap-1.5 rounded-md px-1 py-0.5 text-start text-[12.5px] leading-[1.5] transition-colors hover:bg-row-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none max-md:min-h-11 max-md:items-center max-md:justify-center max-md:text-center max-md:text-sm",
          line.tone === "default" ? "text-muted-foreground hover:text-foreground" : "text-warning-foreground",
        )}
        data-opens={line.opens ?? undefined}
        data-testid="details-what"
        onClick={() => revealDetailsSection(shell.setDetailsOpen, line.opens === "rules" ? "details.rules" : "connectors.apps")}
        title={line.description}
        type="button"
      >
        {line.tone === "default" ? <ShieldCheckIcon aria-hidden="true" className="mt-[3px] size-3.5 shrink-0 max-md:mt-0" /> : <TriangleAlertIcon aria-hidden="true" className="mt-[3px] size-3.5 shrink-0 max-md:mt-0" />}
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
      {phone || !canEdit ? null : (
        <Button
          aria-label={`Edit ${bot.name}`}
          // Touch has no hover (B14): on a coarse pointer it always shows, as a 44px target.
          className="absolute end-0 top-0 opacity-0 transition-opacity group-hover/ident:opacity-100 focus-visible:opacity-100 pointer-coarse:-end-2 pointer-coarse:-top-2 pointer-coarse:size-11 pointer-coarse:opacity-100"
          render={<Link params={{ slug: bot.slug }} to={EDIT_ROUTE} />}
          size="icon-sm"
          title="Edit name, persona and model"
          variant="ghost"
        >
          <PencilIcon />
        </Button>
      )}
    </div>
  );
}
