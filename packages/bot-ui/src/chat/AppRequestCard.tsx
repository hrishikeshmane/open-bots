/**
 * Apps in the chat, Grok's connect cards: the app's logo, its name with a verified mark when it comes
 * from the apps catalog, one line, one pill.
 *
 * - `AppConnectCard`: an app to connect (OpenBot's first run): Connect, or once connected Manage
 *   with a chip per account and "+ Add another account", and the caption under it.
 * - `AppRequestCard` (docs/hld/connect-from-chat.md): a Bot asking for an app it can't use, or an
 *   app that needs signing in again: the Bot's reason as its own words (plain text, never
 *   Markdown), what it says it needs, and one way forward.
 *
 * The work (connecting, the grant editor, the sign-in, Continue) is bot-web's. Props only.
 */
import { AlertCircleIcon, BadgeCheckIcon, CheckIcon, CircleCheckIcon, CircleSlashIcon, PlusIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "../components/button";
import { Spinner } from "../components/spinner";
import { cn } from "../lib/utils";
import { AppTile, type AppTileApp } from "./AppTile";
import { ChatCard, ChatCardBody, ChatCardButton, ChatCardFooter, ChatCardHeader } from "./ChatCard";

export interface AppRequestAction {
  readonly label: string;
  readonly onClick: () => void;
  readonly tone?: "primary" | "secondary" | "ghost";
  readonly busy?: boolean;
  readonly disabled?: boolean;
  readonly testId: string;
}

export interface AppRequestCardProps {
  readonly app: AppTileApp;
  /** The app's logo tile (bot-web's, with the catalog's icon); else its monogram. */
  readonly mark?: ReactNode;
  /** The app comes from the apps catalog (a verified mark by its name). */
  readonly verified?: boolean;
  /** "Scout asks for Gmail", "Gmail needs signing in again". */
  readonly title: string;
  readonly subtitle: string;
  /** The Bot's own reason, quoted (null: none, e.g. a reconnect card). */
  readonly why: { readonly bot: string; readonly text: string } | null;
  /** "It asks to: read and send" (shown, never applied). */
  readonly asks: string | null;
  /** Where things stand, in one line. */
  readonly line: string;
  /** What the owner should know first (the sandbox, an imported Bot's ceiling). */
  readonly notes?: ReadonlyArray<string>;
  readonly tone: "ask" | "done" | "blocked" | "attention";
  readonly actions: ReadonlyArray<AppRequestAction>;
  readonly error?: string | null;
  /** An invalid block: what was wrong (the card offers nothing). */
  readonly invalid?: string | null;
}

export function AppRequestCard(props: AppRequestCardProps) {
  if (props.invalid) {
    return (
      <ChatCard data-state="invalid" data-testid="app-request-card" tone="error">
        <ChatCardHeader icon={<CircleSlashIcon />} subtitle="Nothing was changed" title="This app request can't be used" tone="error" />
        <ChatCardBody className="pb-3">
          <p className="text-[13px] text-muted-foreground max-md:text-sm" data-testid="app-request-problem">
            {props.invalid}
          </p>
        </ChatCardBody>
      </ChatCard>
    );
  }
  return (
    <ChatCard className="rounded-[20px] dark:border-transparent max-md:rounded-[20px]" data-app={props.app.slug} data-state={props.tone} data-testid="app-request-card">
      <AppCardHead
        mark={props.mark ?? <AppTile app={props.app} className="rounded-[12px]" size={44} />}
        name={props.title}
        status={props.tone === "done" ? <CircleCheckIcon aria-hidden="true" className="enter-pop size-4 shrink-0 text-success" /> : props.tone === "attention" ? <AlertCircleIcon aria-hidden="true" className="size-4 shrink-0 text-warning-foreground" /> : null}
        subtitle={props.subtitle}
        verified={props.verified === true}
      />
      <ChatCardBody>
        {props.why ? (
          <figure className="grid gap-0.5">
            <figcaption className="text-xs text-muted-foreground max-md:text-[13px]">{props.why.bot} says:</figcaption>
            {/* Plain text on purpose: the Bot's words, never Markdown or HTML. */}
            <blockquote className="rounded-lg bg-control px-3 py-2 text-[13px] leading-relaxed break-words whitespace-pre-wrap text-strong max-md:text-sm" data-testid="app-request-why" dir="auto">
              {props.why.text}
            </blockquote>
          </figure>
        ) : null}
        {props.asks ? (
          <p className="mt-2 text-[12.5px] text-muted-foreground max-md:text-[13.5px]" data-testid="app-request-asks">
            {props.asks}
          </p>
        ) : null}
        <p className="mt-2 text-[13px] text-foreground max-md:text-sm" data-testid="app-request-line" role="status">
          {props.line}
        </p>
        {(props.notes ?? []).map((note) => (
          <p className="mt-1 text-xs text-warning-foreground max-md:text-[13px]" data-testid="app-request-note" key={note}>
            {note}
          </p>
        ))}
        {props.error ? (
          <p className="mt-2 text-xs text-error-foreground max-md:text-[13px]" data-testid="app-request-error" role="alert">
            {props.error}
          </p>
        ) : null}
      </ChatCardBody>
      {props.actions.length > 0 ? (
        <ChatCardFooter stack>
          {/* One decision row (FLOW-WALK A9): the primary pill last. */}
          {[...props.actions.filter((action) => (action.tone ?? "primary") !== "primary"), ...props.actions.filter((action) => (action.tone ?? "primary") === "primary")].map((action) => (
            <ChatCardButton data-testid={action.testId} disabled={action.disabled === true || action.busy === true} key={action.testId} onClick={action.onClick} tone={action.tone ?? "primary"}>
              {action.busy ? <Spinner className="size-3.5" /> : null}
              {action.label}
            </ChatCardButton>
          ))}
        </ChatCardFooter>
      ) : null}
    </ChatCard>
  );
}

/** The head both cards share: the 44px logo, the name (verified), one line. */
function AppCardHead(props: { readonly mark: ReactNode; readonly name: ReactNode; readonly verified: boolean; readonly subtitle: ReactNode; readonly status?: ReactNode; readonly end?: ReactNode }) {
  return (
    <div className="grid grid-cols-[44px_minmax(0,1fr)_auto] items-center gap-x-3 px-4 pt-4">
      {props.mark}
      <div className="min-w-0">
        <h3 className="flex min-w-0 items-center gap-1.5 text-[16px] leading-snug font-medium text-strong" dir="auto">
          <span className="min-w-0 truncate">{props.name}</span>
          {props.verified ? <BadgeCheckIcon aria-label="From the apps catalog" className="size-4 shrink-0 fill-info text-surface" data-testid="app-verified" role="img" /> : null}
          {props.status}
        </h3>
        <p className="truncate text-[14px] text-muted-foreground" data-testid="app-card-subtitle" dir="auto">
          {props.subtitle}
        </p>
      </div>
      {props.end ? <div className="flex shrink-0 items-center">{props.end}</div> : null}
    </div>
  );
}

export interface AppConnectAccount {
  readonly id: string;
  readonly label: string;
  /** Signed out, or its key was refused: the chip says so. */
  readonly needsSignIn: boolean;
}

export interface AppConnectCardProps {
  readonly slug: string;
  /** The app's logo tile (bot-web's, with the catalog's icon); else its monogram. */
  readonly mark: ReactNode;
  readonly name: string;
  readonly verified: boolean;
  /** "Let OpenBot use Gmail", "Connected · 2 accounts". */
  readonly subtitle: string;
  readonly subtitleTestId?: string;
  readonly connected: boolean;
  /** Connect / Authorize (primary) or Manage (secondary); none on a computer that can't run apps. */
  readonly action: AppRequestAction | null;
  readonly accounts: ReadonlyArray<AppConnectAccount>;
  /** "+ Add another account" where the app takes more than one. */
  readonly addAccount: AppRequestAction | null;
  /** The line under the card ("OpenBot asks before making changes. Disconnect at any time."). */
  readonly caption: string | null;
  readonly error?: string | null;
  /** It turned Connected while on screen: the accounts row lands with enter-pop. */
  readonly landed?: boolean;
  readonly testId?: string;
}

/**
 * Grok's connect card. A Connected state that arrives while it is on screen (`landed`) lands with
 * the accounts row's enter-pop; one already connected just shows.
 */
export function AppConnectCard(props: AppConnectCardProps) {
  const action = props.action;
  return (
    <div className="grid gap-2" data-app={props.slug} data-state={props.connected ? "connected" : "connect"} data-testid={props.testId ?? "app-connect-card"}>
      <div className="rounded-[20px] bg-surface pb-4 shadow-card dark:shadow-none light:border light:border-border-soft">
        <AppCardHead
          end={
            action ? (
              <Button
                className={cn("h-9 rounded-full px-4 text-[14px] before:rounded-full sm:h-9 sm:text-[14px] max-md:h-11", action.tone === "primary" ? null : "bg-control hover:bg-control/80")}
                data-testid={action.testId}
                disabled={action.disabled === true || action.busy === true}
                onClick={action.onClick}
                variant={action.tone === "primary" ? "default" : "ghost"}
              >
                {action.busy ? <Spinner className="size-3.5" /> : null}
                {action.label}
              </Button>
            ) : null
          }
          mark={props.mark}
          name={props.name}
          subtitle={<span data-testid={props.subtitleTestId}>{props.subtitle}</span>}
          verified={props.verified}
        />
        {props.connected && (props.accounts.length > 0 || props.addAccount) ? (
          // The feed's jump pill steps aside from it (bot-web jumpPill.ts): its chips read like buttons.
          <div className={cn("mt-3 flex flex-wrap items-center gap-2 px-4", props.landed && "enter-pop")} data-keep-visible="" data-testid="app-accounts">
            {props.accounts.map((account) => (
              <span className="inline-flex h-8 max-w-full min-w-0 items-center gap-1.5 rounded-full border border-border px-3 text-[14px] text-foreground" data-testid="app-account-chip" key={account.id} title={account.label}>
                <span className="min-w-0 truncate">{account.label}</span>
                {account.needsSignIn ? <AlertCircleIcon aria-label="Needs signing in again" className="size-3.5 shrink-0 text-warning-foreground" role="img" /> : <CheckIcon aria-hidden="true" className="size-3.5 shrink-0 text-success" />}
              </span>
            ))}
            {props.addAccount ? (
              <button
                className="press ms-auto inline-flex h-8 items-center gap-1 rounded-full px-2 text-[14px] text-muted-foreground hover:text-foreground disabled:opacity-60 max-md:h-11"
                data-testid={props.addAccount.testId}
                disabled={props.addAccount.disabled === true || props.addAccount.busy === true}
                onClick={props.addAccount.onClick}
                type="button"
              >
                {props.addAccount.busy ? <Spinner className="size-3.5" /> : <PlusIcon aria-hidden="true" className="size-3.5" />}
                {props.addAccount.label}
              </button>
            ) : null}
          </div>
        ) : null}
        {props.error ? (
          <p className="mt-2 px-4 text-[13px] text-destructive-foreground" role="alert">
            {props.error}
          </p>
        ) : null}
      </div>
      {props.caption ? (
        <p className="px-4 text-[13px] text-muted-foreground" data-testid="app-connect-caption">
          {props.caption}
        </p>
      ) : null}
    </div>
  );
}
