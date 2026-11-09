import type { PlanNotice } from "@open-bots/bot-kit/limits";
import { serverLinksHomeNotice } from "@open-bots/bot-kit/readiness";
import { Button } from "@open-bots/bot-ui/components/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@open-bots/bot-ui/components/empty";
import { Link, Navigate, useRouterState } from "@tanstack/react-router";
import { ChevronRightIcon, GaugeIcon, PlusIcon, ShieldAlertIcon } from "lucide-react";

import { useBotCount, useBotDirectory } from "../../lib/bots";
import { usePlanNotice } from "../../lib/limits";
import { ConnectionNotice } from "../connection/ConnectionNotice";
import { StatusGlyph } from "../connection/ui";
import { setupNextLine } from "../onboarding/readinessText";
import { launcherInfo, useReadiness } from "../onboarding/useReadiness";
import { useOpenBotStart } from "../bots/OpenBotStarter";
import { FirstBotOffer } from "../bots/FirstBotOffer";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { BrandMark } from "../../app/shell/BrandMark";
import { homeEmptyCopy } from "./homeCopy";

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
 * "/" on desktop and tablet (phones show the roster here instead, AppShell): a quiet empty state
 * on T3's Empty (simplify-v04 change 4, P11), with at most one banner above it, only while
 * something keeps Bots from running (readiness, the connection, the 80% plan warning). No
 * dashboard of plumbing, no ⌘K hint (the `?` sheet has it), and no header bar (calm-ui §1.2: the
 * sidebar already says where you are). Its empty state carries the 40px brand mark (shell design §1).
 */
export function HomePage() {
  const { environment, health, report, probe } = useReadiness();
  const linksLine = serverLinksHomeNotice(launcherInfo(probe), Date.now());
  const plan = usePlanNotice(environment?.environmentId ?? null);
  const bots = useBotCount();
  const directory = useBotDirectory();
  // The one Bot to open when there is only one (what `useBotCount` counts, and not hidden).
  const atHome = useRouterState({ select: (state) => state.location.pathname === "/" });
  const onlyBot = bots === 1 ? (directory.records.find((record) => (record.spec !== null || record.project !== null) && record.state?.placement.hidden !== true)?.slug ?? null) : null;
  const connected = environment !== null && health.state === "connected";
  const copy = homeEmptyCopy(bots);
  // An install with no Bots opens into OpenBot (OpenBotStarter): a quiet wait, not the templates.
  const openBot = useOpenBotStart();
  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain" data-testid="home">
        <div className="mx-auto grid w-full max-w-(--chat-max-width) gap-4 px-4 pt-6 empty:hidden sm:px-6">
          <ConnectionNotice showNone />
          {/* Readiness once, and only while something keeps Bots from running (simplify-v04 change 2). */}
          {connected && !report.ready ? (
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
          {connected && linksLine !== null ? <ServerLinksNotice line={linksLine} /> : null}
          {connected ? <PlanWarning notice={plan} /> : null}
        </div>
        {connected && bots === 0 && openBot.due ? (
          <div className="grid flex-1 place-items-center" data-testid="home-openbot">
            <span className="flex items-center gap-2 text-[13px] text-muted-foreground">
              <Spinner className="size-4" /> Setting up OpenBot…
            </span>
          </div>
        ) : connected && bots === 0 && report.ready ? (
          // No Bots (the first one was deleted, or setup skipped it): one path, OpenBot (v0.7 §0); the templates are under New Bot.
          <div className="mx-auto grid w-full max-w-xl gap-4 px-4 py-10 sm:px-6" data-testid="home-empty" data-empty="no-bots">
            <div className="px-1">
              <h2 className="text-[17px] font-semibold text-strong">{copy.title}</h2>
              <p className="text-[13.5px] text-muted-foreground">{copy.description}</p>
            </div>
            <FirstBotOffer className="px-1" />
          </div>
        ) : connected && onlyBot !== null && atHome ? (
          // One Bot: Home is that Bot (v0.7 §0: no "Pick a Bot" with one to pick). Only on "/" itself:
          // Home also renders behind a route modal (Settings), whose address must stay.
          <Navigate params={{ slug: onlyBot }} replace to="/bots/$slug" />
        ) : connected ? (
          <Empty data-testid="home-empty">
            <EmptyHeader>
              {/* The brand's place now that the sidebar has none (shell design §1): here, the tab, the favicon and the account menu's version line. */}
              <BrandMark className="mb-2 size-10" data-testid="home-brand" />
              <EmptyTitle className="text-strong">{copy.title}</EmptyTitle>
              <EmptyDescription>{copy.description}</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button render={<Link to="/bots/new" />} size="sm" variant="outline">
                <PlusIcon />
                New Bot
              </Button>
            </EmptyContent>
          </Empty>
        ) : null}
      </div>
    </>
  );
}
