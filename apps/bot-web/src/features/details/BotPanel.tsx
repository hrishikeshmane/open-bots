/**
 * The Bot panel (docs/design/grok-visual-gap.md §7, Grok's agent panel): the Bot's face and name,
 * then two tabs. Activity is what it does and what comes next: Needs you, Suggested, its Computer,
 * Routines, Recent (its app receipts), Voice and Permissions. Library is what it keeps: Memory,
 * Files and Chats. Every group is a quiet label over one borderless card, and a group with nothing
 * to say isn't there. Switching tabs crossfades the pane (150ms, opacity only); the first pane just
 * appears with the panel.
 */
import { useAtomValue } from "@effect/atom-react";
import { auditRow } from "@open-bots/bot-kit/connectors";
import { PERMISSION_LEVEL_COPY } from "@open-bots/bot-kit/permissions";
import { botRoutines } from "@open-bots/bot-kit/routines";
import { voiceLabel } from "@open-bots/bot-kit/voice";
import { BotAvatar } from "@open-bots/bot-ui/avatar/BotAvatar";
import { Toggle, ToggleGroup } from "@open-bots/bot-ui/components/toggle-group";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useNavigate } from "@tanstack/react-router";
import { BlocksIcon, ChevronRightIcon, ClockIcon, ShieldCheckIcon, Volume2Icon } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

import type { DetailsSectionProps } from "../../app/registry/types";
import type { ShellSelection } from "../../app/shell/selection";
import { useShell } from "../../app/shell/ShellContext";
import { t3 } from "../../connection/client";
import { useIsPhoneCredential } from "../../connection/control";
import { useComputerAvailable } from "../../connection/launcherComputer";
import { useBotRecord } from "../../lib/bots";
import { revealAppsSection, revealDetailsSection, useBotAccess, useBotAudit } from "../../lib/connectors";
import { boundSurfacesOf, useChannels } from "../channels/store";
import { SURFACE_ICONS } from "../channels/surfaceIcon";
import { formatAuditTime } from "../connectors/AppsDetails";
import { AppMark } from "../connectors/parts";
import { FilesSection } from "../files/FilesSection";
import { ChatsSection } from "./ChatsSection";
import { requestRoutineDialog, useRoutineIntent } from "./intents";
import { MemorySection } from "./MemorySection";
import { NeedsYouSection } from "./panelParts";
import { usePermissionLevel } from "./permissionLevel";
import { RoutinesSection } from "./RoutinesSection";
import { ScreenSection } from "./ScreenPreview";
import { suggestedSteps, type Readiness, type SuggestionId } from "./suggested";
import { hideSuggestions, useSuggestionsHidden } from "./suggestedHidden";
import { PanelGroup, PanelRow } from "./ui";
import type { DetailsBot } from "./useDetailsBot";
import { DetailsLoading, useSelectedBot } from "./useSelectedBot";

export type PanelTab = "activity" | "library";

export function BotPanelSection(props: DetailsSectionProps) {
  const state = useSelectedBot(props.selection);
  if (state.status !== "ready") return <DetailsLoading state={state} />;
  return <BotPanel bot={state.bot} key={state.bot.slug} selection={props.selection} />;
}

function BotPanel(props: { readonly bot: DetailsBot; readonly selection: ShellSelection }) {
  const { bot, selection } = props;
  const [tab, setTab] = useState<PanelTab>("activity");
  const switched = useRef(false);
  // The palette's "New routine…" / "Edit …" open their dialog from Activity's Routines.
  const intent = useRoutineIntent(bot.slug);
  useEffect(() => {
    if (intent) setTab("activity");
  }, [intent]);
  // A sheet (tablet, phone) is itself the dark surface: its cards go one step lighter to show.
  const sheet = useShell().mode !== "desktop";
  const pick = (next: PanelTab) => {
    switched.current = true;
    setTab(next);
  };
  return (
    <div className={cn("flex flex-col", sheet && "dark:[--panel-card:var(--control)]")} data-testid="bot-panel" style={bot.color ? ({ "--bot": bot.color } as CSSProperties) : undefined}>
      <div className="flex flex-col items-center gap-3 px-3 pt-4 pb-5 text-center" data-testid="bot-panel-hero">
        <BotAvatar color={bot.color} label={bot.name} shape={bot.shape} size={72} />
        <h2 className="w-full text-[20px] leading-tight font-medium text-balance break-words text-strong">{bot.name}</h2>
      </div>
      <ToggleGroup
        aria-label={`${bot.name}'s panel`}
        className="mx-auto mb-5 gap-1"
        data-testid="bot-panel-tabs"
        onValueChange={(value) => {
          const next = value[0];
          if (next === "activity" || next === "library") pick(next);
        }}
        value={[tab]}
        variant="pill"
      >
        <Toggle className="h-8 rounded-full! px-3.5 text-[15px] data-pressed:bg-control" data-testid="bot-panel-tab-activity" value="activity">
          Activity
        </Toggle>
        <Toggle className="h-8 rounded-full! px-3.5 text-[15px] data-pressed:bg-control" data-testid="bot-panel-tab-library" value="library">
          Library
        </Toggle>
      </ToggleGroup>
      <div
        className={cn("flex flex-col gap-6", switched.current && "enter-fade [--duration-enter:var(--duration-color)]")}
        data-tab={tab}
        data-testid="bot-panel-pane"
        key={tab}
      >
        {tab === "activity" ? <Activity bot={bot} selection={selection} /> : <Library selection={selection} />}
      </div>
    </div>
  );
}

function Activity(props: { readonly bot: DetailsBot; readonly selection: ShellSelection }) {
  const { bot, selection } = props;
  const computer = useComputerAvailable(bot.slug);
  return (
    <>
      <NeedsYouSection selection={selection} />
      <Suggested bot={bot} />
      {/* Only where this install has a computer for Bots (not macOS today): no "Computer is off" tile. */}
      {computer === true ? (
        <PanelGroup label="Computer">
          <ScreenSection selection={selection} variant="panel" />
        </PanelGroup>
      ) : null}
      <RoutinesSection selection={selection} variant="panel" />
      <Recent slug={bot.slug} />
      <Voice slug={bot.slug} />
      <Permissions slug={bot.slug} />
    </>
  );
}

/** Reads what Suggested decides on: apps, routines and channels, each null until known. */
function useReadiness(bot: DetailsBot): Readiness {
  const onComputer = !useIsPhoneCredential();
  const access = useBotAccess(bot.slug);
  const list = useAtomValue(t3.routines.listAtom(bot.environmentId));
  const channels = useChannels();
  return {
    onComputer,
    apps: access === null ? null : access.apps.length,
    routines: list.status === "loading" || list.status === "error" ? null : botRoutines(list.routines, bot.projectId).length,
    channels:
      channels.status === "ready" && channels.list !== null
        ? { bound: boundSurfacesOf(channels, bot.slug).length > 0, connected: channels.list.surfaces.filter((view) => view.connected).map((view) => view.surface) }
        : null,
  };
}

const SUGGESTION_ICON: Readonly<Record<SuggestionId, ReactNode>> = {
  "connect-apps": <BlocksIcon />,
  "create-routine": <ClockIcon />,
  "add-to-slack": <SURFACE_ICONS.slack />,
  "add-to-telegram": <SURFACE_ICONS.telegram />,
};

function Suggested(props: { readonly bot: DetailsBot }) {
  const { bot } = props;
  const navigate = useNavigate();
  const readiness = useReadiness(bot);
  const hidden = useSuggestionsHidden(bot.slug);
  const steps = hidden ? [] : suggestedSteps(readiness);
  if (steps.length === 0) return null;
  const run = (id: SuggestionId) => {
    if (id === "connect-apps") revealAppsSection(navigate, bot.slug);
    else if (id === "create-routine") requestRoutineDialog({ slug: bot.slug, routineId: "new" });
    else void navigate({ to: "/settings", hash: id === "add-to-telegram" ? "telegram" : "slack" });
  };
  return (
    <PanelGroup
      action={
        <button className="h-7 rounded-full px-2 text-[13.5px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring" data-testid="suggested-hide" onClick={() => hideSuggestions(bot.slug)} type="button">
          Hide
        </button>
      }
      label="Suggested"
      testId="details-suggested"
    >
      {steps.map((step) => (
        <PanelRow data-suggestion={step.id} data-testid="suggested-row" heading={step.title} icon={SUGGESTION_ICON[step.id]} key={step.id} onClick={() => run(step.id)} />
      ))}
    </PanelGroup>
  );
}

/** What it did through its apps lately (the connectors audit: its receipts), newest first. */
function Recent(props: { readonly slug: string }) {
  const navigate = useNavigate();
  const audit = useBotAudit(props.slug, 3, 30_000);
  const entries = "value" in audit ? (audit.value?.entries ?? []) : [];
  if (entries.length === 0) return null;
  const open = () => void navigate({ to: "/bots/$slug/apps/activity", params: { slug: props.slug } });
  return (
    <PanelGroup label="Recent" testId="details-recent">
      {entries.map((entry, index) => {
        const row = auditRow(entry, index);
        return (
          <PanelRow
            data-testid="recent-row"
            end={<span className="shrink-0 text-[13px] text-muted-foreground tabular-nums">{formatAuditTime(row.at)}</span>}
            heading={`${row.app}: ${row.action}`}
            icon={<AppMark size={16} slug={row.appSlug ?? "other"} />}
            key={row.key}
            onClick={open}
            subtitle={<span className={row.tone === "bad" ? "text-error-foreground" : row.tone === "warning" ? "text-warning-foreground" : undefined}>{row.label}</span>}
          />
        );
      })}
    </PanelGroup>
  );
}

/** The voice it reads its replies in (BotState `voice`), set in Bot settings › Profile. */
function Voice(props: { readonly slug: string }) {
  const navigate = useNavigate();
  const { record } = useBotRecord(props.slug);
  if (record === null) return null;
  const voice = record.state?.voice ?? null;
  return (
    <PanelGroup label="Voice" testId="details-voice">
      <PanelRow
        data-testid="voice-row"
        end={
          <span className="flex min-w-0 items-center gap-1.5 text-[13px] text-muted-foreground">
            <span className="truncate">{voice === null ? "Default" : voiceLabel(voice)}</span>
            <ChevronRightIcon aria-hidden="true" className="size-4 shrink-0" />
          </span>
        }
        heading="Read aloud"
        icon={<Volume2Icon />}
        onClick={() => revealDetailsSection(navigate, props.slug, "profile")}
      />
    </PanelGroup>
  );
}

/** How much it does without asking (bot-kit permissions), changed in Settings › Permissions. */
function Permissions(props: { readonly slug: string }) {
  const navigate = useNavigate();
  const level = usePermissionLevel(props.slug);
  if (level === null) return null;
  return (
    <PanelGroup label="Permissions" testId="details-permissions">
      <PanelRow
        data-level={level}
        data-testid="permissions-row"
        heading={PERMISSION_LEVEL_COPY[level].line}
        icon={<ShieldCheckIcon />}
        onClick={() => void navigate({ to: "/settings", hash: "bot-permissions" })}
        title={PERMISSION_LEVEL_COPY[level].summary}
        wrap
      />
    </PanelGroup>
  );
}

/** What it keeps: its memory, the files it made and got, and its chats (each section's own rows). */
function Library(props: { readonly selection: ShellSelection }) {
  return (
    // The sections are T3's settings markup: in the panel their headings read as group labels and their cards lose the border.
    <div className="flex flex-col gap-6 [&_[data-settings-scroll-target]_h2]:text-[13.5px] [&_[data-settings-scroll-target]_h2]:font-normal [&_[data-settings-scroll-target]_h2]:text-muted-foreground [&_[data-slot=settings-group]]:rounded-[16px] [&_[data-slot=settings-group]]:border-0 [&_[data-slot=settings-group]]:bg-[var(--panel-card,var(--bot-bubble))] [&_[data-slot=settings-group]]:shadow-none">
      <MemorySection selection={props.selection} variant="panel" />
      <FilesSection selection={props.selection} variant="panel" />
      <ChatsSection selection={props.selection} variant="panel" />
    </div>
  );
}
