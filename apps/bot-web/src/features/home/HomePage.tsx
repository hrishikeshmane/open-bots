import type { PlanNotice } from "@open-bots/bot-kit/limits";
import { serverLinksHomeNotice } from "@open-bots/bot-kit/readiness";
import { EmptyState } from "@open-bots/bot-ui/components/empty-state";
import { Button } from "@open-bots/bot-ui/components/button";
import { Link, Navigate, useRouterState } from "@tanstack/react-router";
import { ChevronRightIcon, GaugeIcon, ShieldAlertIcon } from "lucide-react";

import { usePlanNotice } from "../../lib/limits";
import { ConnectionNotice } from "../connection/ConnectionNotice";
import { StatusGlyph } from "../connection/ui";
import { setupNextLine } from "../onboarding/readinessText";
import { launcherInfo, useReadiness } from "../onboarding/useReadiness";
import { useOpenBotStart } from "../bots/OpenBotStarter";
import { NoBotsPage } from "../bots/FirstBotOffer";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { useLanding } from "./useLandingBot";

/**
 * The Bots' plan window, only at 80% (routines stop at the limit with a plan-limit notice). Below
 * that, or where the login reports none (Bedrock, API keys), the account menu has it
 * (simplify-v04 change 2: no "not reported" line).
 */
function PlanWarning(props: { readonly notice: PlanNotice }) {
  const { notice } = props;
  if (notice.state !== "warn") return null;
  return (
    <div className="flex items-start gap-2 rounded-xl bg-warning-surface px-4 py-3 text-[13px] text-strong" data-state={notice.state} data-testid="home-plan" role="status">
      <GaugeIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-warning-foreground" />
      <span className="min-w-0">
        <span className="block font-medium">{notice.label ? `${notice.label}: ${notice.text}` : notice.text}</span>
        {notice.detail ? <span className="block text-[12.5px] text-foreground/80">{notice.detail}</span> : null}
      </span>
    </div>
  );
}

/**
 * The server's links to other machines or guest sharing keep turning back on (3 times in an hour,
 * readiness `serverLinksHomeNotice`). Once is Diagnostics' and Safety's only (QA alpha.12 P2).
 */
function ServerLinksNotice(props: { readonly line: string }) {
  return (
    <Link
      className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-[13px] text-destructive-foreground hover:bg-destructive/10"
      data-testid="home-server-links"
      hash="diagnostics"
      role="status"
      to="/settings"
    >
      <ShieldAlertIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
      <span className="min-w-0">{props.line}</span>
    </Link>
  );
}

/**
 * "/" on desktop and tablet (phones show the roster here instead, AppShell). Grok has no picker
 * page: with any Bot, Home opens one (the starred Bot, else the sidebar's first: landing.ts). What
 * is left is the calm full-page state for what keeps you from one: no server or a broken
 * connection (ConnectionNotice), OpenBot being made, no Bots at all (a Bot being deleted already
 * counts gone), or every Bot hidden; with at most one quiet line above it while something keeps
 * Bots from running (readiness, the 80% plan warning). Nothing renders while the directory is
 * read, so no empty state flashes before a Bot opens.
 */
export function HomePage() {
  const { environment, health, report, probe } = useReadiness();
  const linksLine = serverLinksHomeNotice(launcherInfo(probe), Date.now());
  const plan = usePlanNotice(environment?.environmentId ?? null);
  const { slug: landing, bots, shown } = useLanding();
  // Only on "/" itself: Home also renders behind a route modal (Settings), whose address must stay.
  const atHome = useRouterState({ select: (state) => state.location.pathname === "/" });
  const connected = environment !== null && health.state === "connected";
  // An install with no Bots opens into OpenBot (OpenBotStarter): a quiet wait, not the templates.
  const openBot = useOpenBotStart();
  if (connected && landing !== null && atHome) return <Navigate params={{ slug: landing }} replace to="/bots/$slug" />;
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain" data-testid="home">
      {/* Only over a Home that stays (no Bots): with any, Home opens one, so nothing may flash first. */}
      {connected && bots === 0 ? (
        <div className="mx-auto grid w-full max-w-(--chat-max-width) gap-4 px-4 pt-6 empty:hidden sm:px-6">
          {/* Readiness once, and only while something keeps Bots from running (simplify-v04 change 2). */}
          {!report.ready ? (
            // A quiet row, not a card (design review 13): the glyph, what's next, a chevron.
            <Link
              className="flex min-w-0 items-center gap-2 self-center rounded-full px-3 py-1.5 text-xs text-muted-foreground hover:bg-row-hover hover:text-foreground"
              data-testid="home-readiness"
              to="/welcome"
            >
              <StatusGlyph status={report.blocked.some((item) => item.status === "error") ? "error" : "todo"} />
              <span className="font-medium text-foreground">Finish setting up</span>
              <span className="min-w-0 truncate">{setupNextLine(report)}</span>
              <ChevronRightIcon className="size-3.5 shrink-0 text-faint" />
            </Link>
          ) : null}
          {linksLine !== null ? <ServerLinksNotice line={linksLine} /> : null}
          <PlanWarning notice={plan} />
        </div>
      ) : null}
      {!connected ? (
        <ConnectionNotice showNone variant="page" />
      ) : bots === 0 && openBot.due ? (
        <EmptyState data-empty="openbot" data-testid="home-openbot" line={<span className="inline-flex items-center gap-2 text-muted-foreground"><Spinner className="size-4" /> Setting up OpenBot…</span>} />
      ) : bots === 0 ? (
        // No Bots (the first one was deleted, or setup skipped it): one path, OpenBot (v0.7 §0); the templates are under New Bot.
        <NoBotsPage data-testid="home-empty" />
      ) : shown === 0 ? (
        <EmptyState
          action={
            <Button className="rounded-full px-4" data-testid="home-show-hidden" render={<Link to="/bots/hidden" />} size="sm" variant="outline">
              Show hidden Bots
            </Button>
          }
          data-empty="all-hidden"
          data-testid="home-empty"
          line="Every Bot is hidden from the sidebar."
        />
      ) : null}
    </div>
  );
}
