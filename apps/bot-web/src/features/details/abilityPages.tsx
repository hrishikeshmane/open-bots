/**
 * What a Bot was given and what it made with it, as sub-pages of its panel's Advanced tab: Routines (its
 * routines, under the card that says whether it saves its own), Helpers (every helper it started,
 * across its chats), Pages (what it rendered for you, the Library's own list) and Skills. Each
 * page opens with the card bot-kit `abilityLine` words: what it is, whether it's open to this Bot,
 * and what decides whether it asks first. The launcher has no per-Bot switch for any of them: the
 * Bot's permission level is the one control, so the card links to it.
 */
import { abilityLine, abilityState, ABILITY_COPY, type BotAbility } from "@open-bots/bot-kit/bots";
import { botHelpers, HELPER_STATE_WORDS, type BotHelperRow, type HelperState } from "@open-bots/bot-kit/chat";
import { relativeAt } from "@open-bots/bot-kit/routines";
import { Button } from "@open-bots/bot-ui/components/button";
import { SettingsGroup } from "@open-bots/bot-ui/components/SettingsGroup";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { BOTS_PROVIDER_INSTANCE_ID, type ThreadId } from "@open-bots/t3-adapter";
import { Link } from "@tanstack/react-router";
import { LayoutDashboardIcon, PuzzleIcon, Repeat2Icon, UsersIcon } from "lucide-react";
import { useMemo, useState, type ComponentType } from "react";

import type { DetailsSectionProps } from "../../app/registry/types";
import { t3 } from "../../connection/client";
import { useShellState } from "../../connection/hooks";
import { runCommand } from "../../lib/commands";
import { useBotPermissionLevel } from "../../lib/permissions";
import { launcherInfo, useLauncher } from "../connection/launcher";
import { PagesSection, useBotPages } from "../files/PagesSection";
import { setPanelPlace } from "./panelNav";
import { RoutinesSection } from "./RoutinesSection";
import { browserZone, PaneNote, PaneSection, RowList, RowStatic, useMinuteNow } from "./ui";
import type { DetailsBot } from "./useDetailsBot";
import { DetailsLoading, useSelectedBot } from "./useSelectedBot";

const ICONS: Readonly<Record<BotAbility, ComponentType<{ readonly className?: string }>>> = { routines: Repeat2Icon, helpers: UsersIcon, pages: LayoutDashboardIcon, skills: PuzzleIcon };

/** The card at the top of each page: what it is, Off / Asks first / Without asking, and what decides that. */
export function AbilityCard(props: { readonly bot: Pick<DetailsBot, "slug" | "model">; readonly ability: BotAbility }) {
  const { bot, ability } = props;
  const level = useBotPermissionLevel(bot.slug);
  const info = launcherInfo(useLauncher());
  const instanceId = bot.model?.instanceId ?? null;
  const state = abilityState(ability, { claude: instanceId === null ? null : instanceId === BOTS_PROVIDER_INSTANCE_ID, guard: info === null ? null : (info.t3Guard ?? "missing"), level });
  const line = abilityLine(ability, state, level);
  const copy = ABILITY_COPY[ability];
  const Icon = ICONS[ability];
  return (
    <SettingsGroup className="flex items-start gap-3 px-3 py-3 sm:px-4" data-state={state.kind} data-testid={`ability-${ability}`} divided={false}>
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1 text-sm">
        {/* The word beside the heading, so the lines under it keep the card's width on a phone. */}
        <div className="flex items-start justify-between gap-3">
          <p className="font-medium text-foreground">{copy.heading}</p>
          {line.status === null ? null : (
            <span className={cn("shrink-0 rounded-full bg-control px-2 py-0.5 text-xs", state.kind === "off" ? "text-faint" : "text-muted-foreground")} data-testid="ability-status">
              {line.status}
            </span>
          )}
        </div>
        <p className="text-muted-foreground">{copy.does}</p>
        {line.detail === null ? null : (
          <p className="mt-1 text-xs text-muted-foreground" data-testid="ability-detail">
            {line.detail}
          </p>
        )}
        {line.levelDecides ? (
          <button
            className="mt-1 inline-flex text-xs text-foreground underline decoration-border underline-offset-2 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-11 max-md:items-center"
            data-testid="ability-level-link"
            onClick={() => setPanelPlace({ slug: bot.slug, tab: "advanced", page: "permissions", dialog: null })}
            type="button"
          >
            Change its level
          </button>
        ) : null}
      </div>
    </SettingsGroup>
  );
}

/** Bot settings › Routines: whether it saves its own, then every routine (the panel's section). */
export function BotRoutinesPage(props: DetailsSectionProps) {
  const state = useSelectedBot(props.selection);
  if (state.status !== "ready") return <DetailsLoading state={state} />;
  return (
    <>
      <AbilityCard ability="routines" bot={state.bot} />
      <RoutinesSection selection={props.selection} />
    </>
  );
}

/** Bot settings › Helpers: whether it starts them, then each one it started, newest first. */
export function BotHelpersPage(props: DetailsSectionProps) {
  const state = useSelectedBot(props.selection);
  if (state.status !== "ready") return <DetailsLoading state={state} />;
  return (
    <>
      <AbilityCard ability="helpers" bot={state.bot} />
      <HelpersStarted bot={state.bot} />
    </>
  );
}

const STATE_TONE: Readonly<Record<HelperState, string>> = { working: "text-muted-foreground", "needs-you": "text-warning-foreground", done: "text-muted-foreground", stopped: "text-faint", failed: "text-destructive" };

/** The one thing to do about a helper: answer it (its cards dock in the chat it came from), stop it, or look at that chat. */
const ACTION: Readonly<Record<HelperState, "answer" | "stop" | "open">> = { "needs-you": "answer", working: "stop", done: "open", stopped: "open", failed: "open" };

function HelpersStarted(props: { readonly bot: DetailsBot }) {
  const { bot } = props;
  const threads = useShellState(bot.environmentId)?.threads;
  const rows = useMemo(() => botHelpers(threads ?? [], bot.projectId), [threads, bot.projectId]);
  const titles = useMemo(() => new Map((threads ?? []).map((thread) => [thread.id as string, thread.title])), [threads]);
  const nowMs = useMinuteNow();
  const [stopping, setStopping] = useState<ReadonlySet<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  const stop = async (threadId: string) => {
    setError(null);
    setStopping((current) => new Set(current).add(threadId));
    const result = await runCommand(t3.thread.interrupt, { environmentId: bot.environmentId, threadId: threadId as ThreadId });
    setStopping((current) => {
      const next = new Set(current);
      next.delete(threadId);
      return next;
    });
    if (!result.ok) setError(result.error);
  };
  return (
    <PaneSection data-testid="bot-helpers" title="Helpers it started">
      {threads === undefined ? (
        <PaneNote>Checking…</PaneNote>
      ) : rows.length === 0 ? (
        <PaneNote data-testid="helpers-empty">None yet. When {bot.name} hands work to a helper, it shows here with what it's doing.</PaneNote>
      ) : (
        <RowList label="Helpers it started" variant="divided">
          {rows.map((row) => (
            <HelperRow bot={bot} key={row.threadId} nowMs={nowMs} onStop={() => void stop(row.threadId)} parentTitle={titles.get(row.parentThreadId) ?? null} row={row} stopping={stopping.has(row.threadId)} />
          ))}
        </RowList>
      )}
      {error === null ? null : (
        <PaneNote className="text-destructive-foreground" role="alert">
          {error}
        </PaneNote>
      )}
    </PaneSection>
  );
}

function HelperRow(props: { readonly bot: DetailsBot; readonly row: BotHelperRow; readonly parentTitle: string | null; readonly nowMs: number; readonly stopping: boolean; readonly onStop: () => void }) {
  const { bot, row } = props;
  const action = ACTION[row.state];
  const started = row.startedAt === "" ? null : relativeAt(row.startedAt, { nowMs: props.nowMs, timeZone: browserZone() });
  const home = row.parentThreadId === bot.homeThread?.id;
  const from = home ? `${bot.name}'s chat` : (props.parentTitle ?? "a side chat");
  const chat = home ? ({ to: "/bots/$slug", params: { slug: bot.slug } } as const) : ({ to: "/bots/$slug/chats/$threadId", params: { slug: bot.slug, threadId: row.parentThreadId } } as const);
  return (
    <RowStatic
      data-state={row.state}
      data-testid="bot-helper-row"
      end={
        action === "stop" ? (
          <Button className="max-md:h-11" data-testid="bot-helper-stop" disabled={props.stopping} onClick={props.onStop} size="xs" variant="outline">
            Stop
          </Button>
        ) : (
          <Button className="max-md:h-11" data-testid={`bot-helper-${action}`} render={<Link {...chat} />} size="xs" variant={action === "answer" ? "default" : "ghost"}>
            {action === "answer" ? "Answer" : "Open chat"}
          </Button>
        )
      }
      heading={<span title={row.name}>{row.name}</span>}
      icon={<UsersIcon />}
      subtitle={
        <>
          <span className={STATE_TONE[row.state]}>{HELPER_STATE_WORDS[row.state]}</span>
          {` · from ${from}${started === null ? "" : ` · ${started}`}`}
        </>
      }
    />
  );
}

/** Bot settings › Pages: that it shows them, then its Pages (the Library's list: each opens in a new tab). */
export function BotPagesPage(props: DetailsSectionProps) {
  const state = useSelectedBot(props.selection);
  if (state.status !== "ready") return <DetailsLoading state={state} />;
  return (
    <>
      <AbilityCard ability="pages" bot={state.bot} />
      <BotPagesList bot={state.bot} />
    </>
  );
}

function BotPagesList(props: { readonly bot: DetailsBot }) {
  const pages = useBotPages(props.bot.slug);
  return (
    <SettingsGroup className="px-3 py-3 sm:px-4" data-testid="bot-pages" divided={false}>
      <PagesSection botName={props.bot.name} heading="Its Pages" list={pages.list} query="" slug={props.bot.slug} />
    </SettingsGroup>
  );
}

/** Bot settings › Skills: that no Bot runs them, and why. */
export function BotSkillsPage(props: DetailsSectionProps) {
  const state = useSelectedBot(props.selection);
  if (state.status !== "ready") return <DetailsLoading state={state} />;
  return <AbilityCard ability="skills" bot={state.bot} />;
}
