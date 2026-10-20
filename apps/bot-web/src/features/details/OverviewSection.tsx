/**
 * Usage and notifications, the first card under More: Computer (status, opens the computer view; only once Bots have
 * one), Usage this week (the Bot's runs and plan share, with a breakdown), Notifications (the launcher's per-Bot push switch).
 */
import { useAtomValue } from "@effect/atom-react";
import { botPushOn } from "@open-bots/bot-kit/notify";
import { runsPhrase, tokenCoverageNotes, tokensPartial } from "@open-bots/bot-kit/usage";
import { Popover, PopoverPopup, PopoverTrigger } from "@open-bots/bot-ui/components/popover";
import { Switch } from "@open-bots/bot-ui/components/switch";
import { Link, useNavigate } from "@tanstack/react-router";
import { BellIcon, ChevronRightIcon, MonitorIcon, SparklesIcon } from "lucide-react";
import { useState } from "react";

import type { DetailsSectionProps } from "../../app/registry/types";
import { t3 } from "../../connection/client";
import { setBotPush, usePush } from "../../lib/push";
import { formatPercent, formatTokens } from "../account/format";
import { useBotBrowser } from "../connection/launcher";
import { computerStatus } from "./computerStatus";
import { useSelectedBot } from "./useSelectedBot";
import type { DetailsBot } from "./useDetailsBot";
import { useBotUsage } from "./useBotUsage";
import { browserZone, PaneSection, RowButton, RowList, RowStatic, UsageMeter, useMinuteNow } from "./ui";

function ComputerRow(props: { readonly bot: DetailsBot; readonly nowMs: number }) {
  const navigate = useNavigate();
  const threadId = props.bot.homeThread?.id ?? null;
  const computer = useAtomValue(t3.computer.computerAtom(props.bot.environmentId, threadId));
  const chat = useAtomValue(t3.thread.chatOutlineAtom(props.bot.environmentId, threadId));
  // Bots get no browser in the MVP (its tabs could share the user's sign-ins): the launcher says so.
  // While it doesn't answer, what it said last; never a guess (QA pass 2, shot 39: "Idle ›").
  const browser = useBotBrowser();
  const status = computerStatus(computer, chat, { nowMs: props.nowMs, timeZone: browserZone(), botBrowser: browser.allowed, checking: browser.checking });
  // Nothing that isn't built is on screen (simplify-v04 change 2): no row until a Bot has a computer to watch.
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

function UsageRow(props: { readonly bot: DetailsBot; readonly nowMs: number }) {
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
export function NotificationsRow(props: { readonly bot: Pick<DetailsBot, "slug" | "name"> }) {
  const push = usePush();
  const pushInfo = "value" in push ? push.value : null;
  // Set up means ntfy on with a topic, or any browser subscribed to Web Push (This device).
  const configured = pushInfo?.configured === true;
  const delivering = configured || (pushInfo?.webPush?.subscriptions.length ?? 0) > 0;
  const on = pushInfo !== null && delivering && botPushOn(pushInfo.config, props.bot.slug);
  const loading = pushInfo === null && push.status === "loading";
  return (
    <RowStatic
      data-push={on ? "on" : "off"}
      data-push-setup={delivering ? "ready" : loading ? "loading" : "none"}
      data-testid="details-notifications"
      end={
        <Switch
          aria-label={`Notifications from ${props.bot.name}`}
          checked={on}
          className="relative max-md:pointer-coarse:after:absolute max-md:pointer-coarse:after:-inset-3.5"
          data-testid="details-notifications-switch"
          disabled={!delivering}
          onCheckedChange={(checked) => void setBotPush(props.bot.slug, checked)}
        />
      }
      icon={<BellIcon />}
      subtitle={
        delivering ? (
          !on ? "Muted for this Bot" : configured ? "Pushes to your phone" : "Pushes to your devices"
        ) : loading ? (
          "Loading…"
        ) : (
          <>
            Set up push in{" "}
            <Link className="underline decoration-border underline-offset-2 hover:text-foreground max-md:inline-flex max-md:min-h-11 max-md:items-center" data-testid="details-notifications-settings" hash="notifications" to="/settings">
              Settings › Notifications
            </Link>
          </>
        )
      }
      heading="Notifications"
      // The set-up line carries the Settings link: it wraps rather than truncating the link away.
      wrapSubtitle={!delivering}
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
