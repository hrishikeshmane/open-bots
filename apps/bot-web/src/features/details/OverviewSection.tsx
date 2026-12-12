/**
 * Usage and notifications, the first card under More: Computer (status, opens the Computer page: the Bot's own browser,
 * On/Off and Sign out there; only when the launcher has one, docs/hld/computer-use.md), Usage this week (the Bot's runs and plan share, with a breakdown), Notifications (the launcher's per-Bot push switch).
 */
import { useAtomValue } from "@effect/atom-react";
import { botPushOn } from "@open-bots/bot-kit/notify";
import { runsPhrase, tokenCoverageNotes, tokensPartial } from "@open-bots/bot-kit/usage";
import { Popover, PopoverPopup, PopoverTrigger } from "@open-bots/bot-ui/components/popover";
import { Button } from "@open-bots/bot-ui/components/button";
import { Switch } from "@open-bots/bot-ui/components/switch";
import { Link, useNavigate } from "@tanstack/react-router";
import { BellIcon, ChevronRightIcon, MonitorIcon, SparklesIcon } from "lucide-react";
import { useState } from "react";

import type { DetailsSectionProps } from "../../app/registry/types";
import { t3 } from "../../connection/client";
import { useServiceWorkerState } from "../../lib/pwa";
import { setBotPush, usePush } from "../../lib/push";
import { botPushRow, deviceSupport, enableDevicePush, usePushPermission } from "../../lib/webpush";
import { BOT_PUSH_SET_UP } from "../settings/DevicePush";
import { settingsLink } from "../settings/sections";
import { formatPercent, formatTokens } from "../account/format";
import { useLauncherComputer } from "../../connection/launcherComputer";
import { computerStatus } from "./computerStatus";
import { useSelectedBot } from "./useSelectedBot";
import type { DetailsBot } from "./useDetailsBot";
import { useBotUsage } from "./useBotUsage";
import { browserZone, PaneSection, RowButton, RowList, RowStatic, UsageMeter, useMinuteNow } from "./ui";

function ComputerRow(props: { readonly bot: DetailsBot; readonly nowMs: number }) {
  const navigate = useNavigate();
  const threadId = props.bot.homeThread?.id ?? null;
  const chat = useAtomValue(t3.thread.chatOutlineAtom(props.bot.environmentId, threadId));
  // The Bot's own browser, from the launcher (never T3's: its tabs could share your sign-ins).
  const computer = useLauncherComputer(props.bot.slug);
  const status = computerStatus(computer, chat, { nowMs: props.nowMs, timeZone: browserZone() });
  // Nothing that isn't built is on screen (simplify-v04 change 2): no row without a launcher computer.
  if (!status.available) return null;
  return (
    <RowButton
      data-state={status.live ? "live" : "idle"}
      data-testid="details-computer"
      end={<ChevronRightIcon className="size-4 text-muted-foreground" />}
      icon={<MonitorIcon />}
      onClick={() => void navigate({ to: "/bots/$slug/computer", params: { slug: props.bot.slug } })}
      subtitle={
        <span className="inline-flex items-center gap-1.5">
          {status.live ? <span aria-hidden="true" className="size-1.5 rounded-full bg-success" /> : null}
          {status.text}
        </span>
      }
      heading="Computer"
    />
  );
}

export function UsageRow(props: { readonly bot: DetailsBot; readonly nowMs: number }) {
  // The host-wide summary (the share) is asked for once the breakdown opens: Usage is open.
  const [opened, setOpened] = useState(false);
  const { usage, meter, estimating, summaryError, counting, historyError, backfill } = useBotUsage(props.bot.environmentId, props.bot.homeThread?.id ?? null, props.nowMs, opened);
  const runs = runsPhrase(usage);
  // "+": the tokens (and the share) are a lower bound; the breakdown says why.
  const plus = tokensPartial(usage) ? "+" : "";
  const subtitle =
    usage.runs === 0 && usage.reportedTurns === 0
      ? usage.runsComplete && !counting
        ? `No replies ${usage.week.basis === "plan" ? "this week" : "in the last 7 days"}`
        : "Counting replies…"
      : usage.sharePercent !== null
        ? `≈${formatPercent(usage.sharePercent)}${plus} · ${runs}`
        : usage.reportedTurns > 0
          ? // Without cache reads: they are most of the raw total and little of the cost (RC-06).
            `${formatTokens(usage.freshTokens)}${plus} tokens · ${runs}`
          : // Nothing reported is nothing to say (simplify-v04 change 2); the breakdown explains.
            capitalize(runs);
  const title = usage.week.basis === "plan" ? "Usage this week" : "Usage, last 7 days";
  return (
    <Popover onOpenChange={(open) => (open ? setOpened(true) : undefined)}>
      <PopoverTrigger
        render={
          <RowButton
            data-backfill={backfill.status}
            data-runs={usage.runsComplete && !counting ? usage.runs : undefined}
            data-testid="details-usage"
            end={usage.ofUsed !== null ? <UsageMeter fraction={usage.ofUsed} label={`About ${Math.round(usage.ofUsed * 100)}% of this week's plan use`} /> : undefined}
            icon={<SparklesIcon />}
            subtitle={subtitle}
            heading={title}
          />
        }
      />
      <PopoverPopup align="start" className="w-72 max-md:w-[calc(100vw-2rem)]" side="bottom">
        <UsageBreakdown backfill={backfill} counting={counting} estimating={estimating} historyError={historyError} meter={meter} summaryError={summaryError} usage={usage} />
      </PopoverPopup>
    </Popover>
  );
}

function Line(props: { readonly label: string; readonly value: string; readonly note?: string | undefined; readonly testId?: string }) {
  return (
    <div className="grid grid-cols-[auto_1fr] items-baseline gap-x-3" data-testid={props.testId}>
      <dt className="text-muted-foreground">{props.label}</dt>
      <dd className="text-end text-foreground tabular-nums">
        {props.value}
        {props.note ? <span className="block text-2xs text-muted-foreground">{props.note}</span> : null}
      </dd>
    </div>
  );
}

const capitalize = (text: string) => (text ? text[0]!.toUpperCase() + text.slice(1) : text);

function UsageBreakdown(props: {
  readonly usage: ReturnType<typeof useBotUsage>["usage"];
  readonly meter: ReturnType<typeof useBotUsage>["meter"];
  readonly estimating: boolean;
  readonly summaryError: string | null;
  readonly counting: boolean;
  readonly historyError: string | null;
  readonly backfill: ReturnType<typeof useBotUsage>["backfill"];
}) {
  const { usage, meter } = props;
  const tokens = usage.tokens;
  const partial = tokensPartial(usage);
  const withTokens = usage.runs - usage.runsWithoutTokens;
  // Why older runs have no tokens here: T3 keeps them in the thread's full record only.
  const olderRuns =
    props.backfill.status === "too-large"
      ? `this chat's full record is now too large to read here, so tokens cover ${withTokens === 1 ? "1 reply" : `${withTokens} replies`}`
      : props.backfill.status === "loading"
        ? "reading this chat's full record…"
        : props.backfill.status === "error"
          ? `this chat's full record couldn't be read (${props.backfill.error ?? "unknown error"})`
          : "they are newer than the record read a few minutes ago";
  const notes = tokenCoverageNotes(usage, olderRuns);
  const runsNote = [
    usage.routineRuns > 0 ? `${usage.routineRuns} by routines` : null,
    usage.runsComplete ? null : props.counting ? "counting older replies…" : props.historyError ? `older replies not counted: ${props.historyError}` : "older replies not counted yet",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="grid gap-3 text-xs" data-testid="usage-breakdown">
      <div>
        <div className="text-sm font-medium text-foreground">{usage.week.basis === "plan" ? "This week" : "The last 7 days"}</div>
        <div className="text-muted-foreground">This Bot's home chat and its routines</div>
      </div>
      <dl className="grid gap-1.5">
        <Line label="Runs" note={runsNote || undefined} testId="usage-runs" value={usage.runsComplete ? String(usage.runs) : `≥ ${usage.runs}`} />
        <Line
          label="Tokens"
          note={usage.reportedTurns > 0 ? "New input, cache writes and output" : "The provider reports no tokens per reply"}
          testId="usage-tokens"
          value={usage.reportedTurns > 0 ? `${formatTokens(usage.freshTokens)}${partial ? "+" : ""}` : "—"}
        />
        {usage.reportedTurns > 0 ? (
          <>
            <Line label="Input" testId="usage-input" value={formatTokens(tokens.uncachedInput)} />
            <Line label="Cache writes" testId="usage-cache-writes" value={formatTokens(tokens.cacheCreation)} />
            <Line label="Output" testId="usage-output" value={formatTokens(tokens.output)} />
            <Line
              label="Cache reads"
              note="Earlier context sent again with each call, billed at about a tenth of new input; not in Tokens"
              testId="usage-cache-reads"
              value={formatTokens(tokens.cachedInput)}
            />
          </>
        ) : null}
        {usage.planUsedPercent !== null ? <Line label={meter?.label ?? "Plan"} testId="usage-plan" value={`${formatPercent(usage.planUsedPercent)} used`} /> : null}
        {usage.sharePercent !== null ? <Line label="This Bot" note={partial ? "estimate, from the tokens above: at least this" : "estimate"} testId="usage-share" value={`≈${formatPercent(usage.sharePercent)}${partial ? "+" : ""} of the plan`} /> : null}
      </dl>
      {notes.length > 0 ? (
        <p className="text-2xs leading-relaxed text-muted-foreground" data-testid="usage-token-notes">
          The tokens are a lower bound: {notes.join("; ")}.
        </p>
      ) : null}
      <p className="border-t border-border/50 pt-2.5 text-2xs leading-relaxed text-muted-foreground">
        Replies and tokens are the server's records for this Bot (main agent; {usage.subagentTurns > 0 ? `${usage.subagentTurns} ${usage.subagentTurns === 1 ? "reply" : "replies"} also ran subagents, not counted` : "subagents not counted"}).{" "}
        {usage.planUsedPercent === null
          ? meter?.note
            ? `${meter.note} So there is no plan share.`
            : "No plan window, so there is no plan share."
          : usage.sharePercent !== null
            ? "The share is an estimate: this Bot's tokens, weighted like list prices, against all of this host's usage in the server's scan, times the plan's use."
            : props.estimating
              ? "Estimating the share from this host's usage…"
              : props.summaryError
                ? `The share needs the server's usage summary: ${props.summaryError}`
                : "No tokens to compare yet, so there is no share."}
      </p>
    </div>
  );
}

/**
 * A Bot's notifications are the launcher's pushes (ntfy or Web Push, docs/hld/phone-loop.md): its
 * switch is the launcher's `mutedBots`. While push isn't set up nothing can arrive, so the switch
 * is off and disabled, with one line on how to set it up (the stored choice holds for when it is).
 * Nothing here notifies from the browser itself (research 18 bug 1).
 */
/**
 * The Bot's push switch. With pushes going somewhere it mutes or unmutes the Bot (the launcher's
 * `mutedBots`). Without, turning it on sets this browser up for pushes right here (Settings › This
 * device's own flow, lib/webpush), with the Bot on; where this browser can't, the row says why and
 * links straight to the Settings row that can (DevicePush `BOT_PUSH_SET_UP`).
 */
export function NotificationsRow(props: { readonly bot: Pick<DetailsBot, "slug" | "name"> }) {
  const push = usePush();
  const pushInfo = "value" in push ? push.value : null;
  const worker = useServiceWorkerState();
  // Live: allowing notifications in the browser's settings shows here without a reload.
  const permission = usePushPermission();
  const row = botPushRow({ info: pushInfo, loading: push.status === "loading", support: worker === "starting" ? "ok" : deviceSupport(worker, permission), on: (info) => botPushOn(info.config, props.bot.slug) });
  const [setting, setSetting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const turnOn = async () => {
    setSetting(true);
    setProblem(null);
    const result = await enableDevicePush();
    if (result.ok && pushInfo !== null && !botPushOn(pushInfo.config, props.bot.slug)) await setBotPush(props.bot.slug, true);
    setSetting(false);
    if (!result.ok) setProblem(result.error);
  };
  const label = `Notifications from ${props.bot.name}`;
  const switchClass = "relative max-md:pointer-coarse:after:absolute max-md:pointer-coarse:after:-inset-3.5";
  const elsewhere = row.kind === "set-up-elsewhere" ? BOT_PUSH_SET_UP[row.why] : null;
  return (
    <RowStatic
      data-push={row.kind === "delivering" && row.on ? "on" : "off"}
      data-push-setup={row.kind === "delivering" ? "ready" : row.kind === "loading" ? "loading" : row.kind === "set-up-here" ? "here" : "none"}
      data-testid="details-notifications"
      end={
        row.kind === "delivering" ? (
          <Switch aria-label={label} checked={row.on} className={switchClass} data-testid="details-notifications-switch" onCheckedChange={(checked) => void setBotPush(props.bot.slug, checked)} />
        ) : row.kind === "set-up-here" ? (
          <Switch
            aria-label={label}
            checked={setting}
            className={switchClass}
            data-testid="details-notifications-switch"
            disabled={setting}
            onCheckedChange={(checked) => {
              if (checked) void turnOn();
            }}
          />
        ) : elsewhere !== null ? (
          <Button className="max-md:h-11" data-testid="details-notifications-settings" render={<Link {...settingsLink(elsewhere.row)} />} size="xs" variant="outline">
            Set up
          </Button>
        ) : null
      }
      icon={<BellIcon />}
      subtitle={
        row.kind === "delivering" ? (
          !row.on ? "Muted for this Bot" : row.via === "phone" ? "Pushes to your phone" : "Pushes to your devices"
        ) : row.kind === "loading" ? (
          "Loading…"
        ) : row.kind === "set-up-here" ? (
          problem !== null ? (
            <span className="text-warning-foreground" data-testid="details-notifications-problem" role="alert">
              {problem}
            </span>
          ) : setting ? (
            "Asking this browser…"
          ) : (
            "Off. Turn on to get a push on this device when it needs you, even with OpenBots closed."
          )
        ) : (
          elsewhere?.text
        )
      }
      heading="Notifications"
      // The set-up lines say why and what to do: they wrap rather than truncate.
      wrapSubtitle={row.kind !== "delivering"}
    />
  );
}

export function OverviewSection(props: DetailsSectionProps) {
  const state = useSelectedBot(props.selection);
  const nowMs = useMinuteNow();
  if (state.status !== "ready") return null;
  return (
    <PaneSection hideTitle title="Usage and notifications">
      <RowList variant="divided">
        <ComputerRow bot={state.bot} nowMs={nowMs} />
        <UsageRow bot={state.bot} nowMs={nowMs} />
        <NotificationsRow bot={state.bot} />
      </RowList>
    </PaneSection>
  );
}
