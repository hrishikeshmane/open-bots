/**
 * The pages of "{Name} settings" (features/bots/BotSettingsPage.tsx) this feature registers that are
 * more than one section component: Permissions headed by the safety line, Computer (the switch, then
 * Open screen) and Notifications (with the Bot's usage). Each is today's rows and words; nothing here decides anew.
 */
import { chatSafetyLine } from "@open-bots/bot-kit/chat";
import { Button } from "@open-bots/bot-ui/components/button";
import { SettingsGroup } from "@open-bots/bot-ui/components/SettingsGroup";
import { Switch } from "@open-bots/bot-ui/components/switch";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { RUNTIME_MODES, type ThreadId } from "@open-bots/t3-adapter";
import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import { MonitorIcon, ShieldCheckIcon, TriangleAlertIcon } from "lucide-react";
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
import { LevelGlyph, LevelMenu, levelFailedText, useLevelChoice } from "./PermissionLevel";
import { RulesSection } from "./RulesSection";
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

/**
 * Bot settings › Permissions: the safety line on top with the level's control (./PermissionLevel,
 * the panel's own: each level with what runs and what asks), then the saved rules (or the one line
 * saying there are none). A phone sees the level; it changes on the computer.
 */
export function BotRulesPage(props: DetailsSectionProps) {
  const slug = props.selection.kind === "bot" ? props.selection.slug : null;
  const { line, access, rules } = useBotSafetyLine(slug);
  const choice = useLevelChoice(slug ?? "");
  const { level } = choice;
  const empty = rules.status !== "off" && rules.status !== "error" && rules.view?.status === "ok" && rules.view.rules.length === 0;
  return (
    <>
      <SettingsGroup className="flex flex-wrap items-start gap-x-3 gap-y-2.5 px-3 py-3 sm:px-4" data-testid="bot-settings-safety" divided={false}>
        <div className="flex min-w-0 flex-1 basis-64 items-start gap-3">
          {line.tone === "default" ? <ShieldCheckIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" /> : <TriangleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning-foreground" />}
          <div className="min-w-0 text-sm">
            <p className="font-medium text-foreground" data-asks-first={line.asksFirst ? "" : undefined} data-testid="bot-settings-asks-first">
              {line.label}
            </p>
            <p className="text-muted-foreground">{line.detail}</p>
            {/* What it can reach, when there is more to say than the line's apps ("Gmail (read, drafts…)"). */}
            {access && access.state !== "none" && !line.description.includes(access.line) ? (
              <p className={cn("mt-1 text-xs", access.state === "paused" ? "text-warning-foreground" : "text-muted-foreground")} data-state={access.state} data-testid="bot-settings-access">
                {access.line}
              </p>
            ) : null}
            {choice.failed !== null ? (
              <p className="mt-1 text-xs text-error-foreground" data-testid="bot-settings-level-error" role="alert">
                {levelFailedText(choice.failed)}
              </p>
            ) : null}
          </div>
        </div>
        {level === null ? null : choice.editable ? (
          <LevelMenu
            choice={{ ...choice, level }}
            described
            popupClassName="w-80 max-w-[calc(100vw-2rem)]"
            trigger={
              <Button aria-label="Change its permission level" className="shrink-0 max-md:ms-7 max-md:h-11" data-level={level} data-saved={choice.saved || undefined} data-testid="bot-settings-level" size="sm" variant="outline" />
            }
          >
            Change
            <LevelGlyph saved={choice.saved} />
          </LevelMenu>
        ) : (
          <p className="shrink-0 text-xs text-muted-foreground max-md:ms-7 sm:pt-0.5" data-testid="bot-settings-level-phone">
            Change this on your computer.
          </p>
        )}
      </SettingsGroup>
      <RulesSection selection={props.selection} />
      {empty ? (
        // The page's title and the safety line above say what this is: the card says only that there are none.
        <PaneSection hideTitle title="Saved rules">
          <PaneNote data-testid="rules-empty">No saved rules. "Always allow" on a card saves one, for exactly what the card showed.</PaneNote>
        </PaneSection>
      ) : null}
    </>
  );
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
