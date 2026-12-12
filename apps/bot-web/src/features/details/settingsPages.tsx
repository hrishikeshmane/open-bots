/**
 * Bot panel sub-pages (./panelPages) that are more than one section component: Computer (the
 * switch, then Open screen) and Notifications (with the Bot's usage), plus the Bot's safety line
 * the Saved rules page reads. Each is today's rows and words; nothing here decides anew.
 */
import { chatSafetyLine } from "@open-bots/bot-kit/chat";
import { Button } from "@open-bots/bot-ui/components/button";
import { Switch } from "@open-bots/bot-ui/components/switch";
import { RUNTIME_MODES, type ThreadId } from "@open-bots/t3-adapter";
import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import { MonitorIcon } from "lucide-react";
import { useState, useSyncExternalStore } from "react";

import type { DetailsSectionProps } from "../../app/registry/types";
import { useBotPermissionLevel } from "../../lib/permissions";
import { useShell } from "../../app/shell/ShellContext";
import { appAtomRegistry } from "../../lib/atomRegistry";
import { useBotRecord } from "../../lib/bots";
import { botChatOfPath } from "../../lib/presence";
import { t3 } from "../../connection/client";
import { launcherControlClient, useIsPhoneCredential } from "../../connection/control";
import { useLauncherComputer } from "../../connection/launcherComputer";
import { useBotAccess } from "../../lib/connectors";
import { useBotRules } from "../../lib/savedRules";
import { toast } from "../../lib/toast";
import { COMPUTER_HELP, computerStatus } from "./computerStatus";
import { NotificationsRow, UsageRow } from "./OverviewSection";
import { PaneNote, PaneSection, RowList, RowStatic, browserZone, useMinuteNow } from "./ui";
import type { DetailsBot } from "./useDetailsBot";
import { DetailsLoading, useSelectedBot } from "./useSelectedBot";

/**
 * Whether the Bot's chat on screen (its home chat, or the side chat behind the panel or the modal)
 * holds "Allow edits this session" in this tab (features/chat/useEditGrant): then edits go ahead
 * without asking, and the safety line says so.
 */
export function useShownChatEditsAllowed(slug: string | null): boolean {
  const { pathname } = useShell();
  const { directory, record } = useBotRecord(slug ?? "");
  const shown = slug === null ? null : botChatOfPath(pathname, slug);
  const threadId = shown === null ? null : (shown.threadId ?? record?.homeThread?.id ?? null);
  const environmentId = directory.environmentId;
  const grant = useSyncExternalStore(t3.thread.editGrants.subscribe, () =>
    environmentId === null || threadId === null ? null : t3.thread.editGrants.peek(appAtomRegistry, environmentId, threadId as ThreadId),
  );
  return grant !== null;
}

/** The safety line, as the panel's foot says it ("Asks first · 2 rules · Gmail"), for one Bot: never more than holds. */
export function useBotSafetyLine(slug: string | null) {
  const access = useBotAccess(slug);
  const rules = useBotRules(slug);
  const editsThisSession = useShownChatEditsAllowed(slug);
  const level = useBotPermissionLevel(slug);
  const activeRules = rules.view?.status === "ok" ? rules.view.rules.filter((rule) => rule.suspended === null).length : 0;
  return { line: chatSafetyLine({ runtimeMode: RUNTIME_MODES.supervised, bot: true, access: access ?? null, rules: activeRules, editsThisSession, level }), access, rules };
}

/** Bot settings › Computer: the switch, then Open screen (the Computer page), as the page itself words them. */
export function BotComputerPage(props: DetailsSectionProps) {
  const state = useSelectedBot(props.selection);
  if (state.status !== "ready") return <DetailsLoading state={state} />;
  return <ComputerSettings bot={state.bot} />;
}

function ComputerSettings(props: { readonly bot: DetailsBot }) {
  const { bot } = props;
  const computer = useLauncherComputer(bot.slug);
  const chat = useAtomValue(t3.thread.chatOutlineAtom(bot.environmentId, bot.homeThread?.id ?? null));
  const nowMs = useMinuteNow();
  const phone = useIsPhoneCredential();
  const [switching, setSwitching] = useState(false);
  const status = computerStatus(computer, chat, { nowMs, timeZone: browserZone() });
  const info = computer.status === "ready" || computer.status === "error" ? computer.info : null;
  const setEnabled = async (enabled: boolean) => {
    const control = launcherControlClient();
    if (control === null) return;
    setSwitching(true);
    const result = await control.computer.setEnabled(bot.slug, enabled);
    setSwitching(false);
    if (result.ok) computer.apply(result.value);
    else toast({ type: "error", title: enabled ? "Couldn't turn the computer on" : "Couldn't turn the computer off", description: result.error });
  };
  return (
    <PaneSection data-testid="bot-settings-computer" hideTitle title="Computer">
      {!status.available ? (
        <PaneNote>There's no browser for Bots on this computer yet.</PaneNote>
      ) : (
        <RowList variant="divided">
          <RowStatic
            data-state={status.live ? "live" : status.on ? "on" : "off"}
            end={
              <Switch
                aria-label={`${bot.name}'s computer`}
                checked={info?.enabled === true}
                data-testid="bot-settings-computer-switch"
                disabled={phone || switching || info === null}
                onCheckedChange={(checked) => void setEnabled(checked)}
              />
            }
            heading="Computer"
            icon={<MonitorIcon />}
            subtitle={phone ? `${status.text} · turn it on or off on your computer` : status.text}
          />
          <div className="flex items-center justify-between gap-3 px-3 py-3 sm:px-4">
            <p className="text-xs text-muted-foreground">{COMPUTER_HELP}</p>
            <Button className="shrink-0 max-md:h-11" data-testid="bot-settings-open-screen" render={<Link params={{ slug: bot.slug }} to="/bots/$slug/computer" />} size="sm" variant="outline">
              Open screen
            </Button>
          </div>
        </RowList>
      )}
    </PaneSection>
  );
}

/** Bot settings › Notifications: its push switch, then what it did this week (the panel's old card without the Computer row). */
export function BotUsagePage(props: DetailsSectionProps) {
  const state = useSelectedBot(props.selection);
  const nowMs = useMinuteNow();
  if (state.status !== "ready") return <DetailsLoading state={state} />;
  return (
    <PaneSection data-testid="bot-settings-usage" hideTitle title="Notifications">
      <RowList variant="divided">
        <NotificationsRow bot={state.bot} />
        <UsageRow bot={state.bot} nowMs={nowMs} />
      </RowList>
    </PaneSection>
  );
}
