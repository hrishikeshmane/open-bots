/**
 * An app in the chat (docs/hld/connect-from-chat.md): a Bot asking for an app it can't use, or an
 * app that needs signing in again. It shows the app, the Bot's reason as its own words (plain text,
 * never Markdown), what it says it needs, and one way forward; the work (the grant editor, the
 * sign-in, Continue) is bot-web's. Props only.
 */
import { CircleCheckIcon, CircleSlashIcon, KeyRoundIcon, PlugIcon } from "lucide-react";

import { Spinner } from "../components/spinner";
import { appIcon, AppChip, type AppTileApp } from "./AppTile";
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
  const Icon = props.tone === "done" ? CircleCheckIcon : props.tone === "attention" ? KeyRoundIcon : props.tone === "blocked" ? PlugIcon : appIcon(props.app.icon);
  return (
    <ChatCard data-app={props.app.slug} data-state={props.tone} data-testid="app-request-card">
      <ChatCardHeader end={<AppChip app={props.app} />} icon={<Icon />} subtitle={props.subtitle} title={props.title} />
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
          {props.actions.map((action) => (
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
