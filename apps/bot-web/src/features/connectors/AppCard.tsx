/**
 * One app card (docs/design/apps-v2.md §1.1, Grok's Connect Apps row): a 40px logo, the name, one
 * line, one end control. The card opens the app's detail; the end control does its own thing:
 * Connect (adds the app if it isn't yet, then signs in), Add, Connected (green words), Sign in
 * again, or, while signing in, a spinner with Cancel and "Finish in the window that opened".
 * `line` replaces the card's own line (Manage's "alex@example.com · 12 actions").
 */
import { addAppErrorText, cardLine, entrySignIn, signInMethods, type AppCard as Card } from "@open-bots/bot-kit/connectors";
import type { ExecutorStatus } from "@open-bots/bot-kit/control";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { CircleCheckIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useIsPhoneCredential } from "../../connection/control";
import { addCardApp } from "./appsModel";
import { pushView } from "./dialogStore";
import { AppMark, SmallButton } from "./parts";
import { openSignInPopup, resetConnectFlow, startAppConnect, useConnectFlow, type ConnectFlow } from "./useConnectFlow";

/** What a card's Connect does: add it when needed, then sign in (a popup opened during the click). */
export async function connectCard(card: Card, status: ExecutorStatus | null, { account }: { readonly account?: string } = {}): Promise<string | null> {
  const requirement = card.app?.requirements[0] ?? null;
  const on = status?.configured === true && status.reachable;
  const methods = signInMethods(requirement);
  const browser = card.app !== null ? methods[0]?.type === "oauth2" && methods[0].grant !== "client_credentials" : card.preset !== null || entrySignIn(card.entry).browser;
  const provider = requirement?.providerName ?? card.name;
  // Opened now, while the click counts; pointed at the service once the launcher answers.
  const popup = browser && on ? openSignInPopup(provider) : null;
  let app = card.app;
  if (app === null) {
    const added = await addCardApp(card);
    if (!added.ok) {
      popup?.close();
      return addAppErrorText(added);
    }
    app = added.value.app;
    // Set up just now (no click left for a window), or nothing to sign in to: the card says what's next.
    if (app === null || app.requirements.length === 0 || added.value.setUp) {
      popup?.close();
      return null;
    }
  }
  const first = app.requirements[0];
  if (!first) {
    popup?.close();
    return null;
  }
  await startAppConnect(app, first.name, { popup, ...(account ? { account } : {}) });
  return null;
}

/** Grok's grey pill (Connect, Add, Sign in again). */
const PILL = "h-8 rounded-full bg-control px-4 text-[14px] font-normal before:rounded-full hover:bg-control/80 sm:h-8 sm:text-[14px]";

export function AppCardView(props: { readonly card: Card; readonly status: ExecutorStatus | null; readonly focused?: boolean; readonly line?: string }) {
  const { card } = props;
  const phone = useIsPhoneCredential();
  const requirement = card.app?.requirements[0] ?? null;
  const { flow, cancel, showWindow } = useConnectFlow(card.app, requirement?.name ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const done = flow.status === "done" && flow.seen ? flow : null;
  const landed = done !== null && card.state === "connected";
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (props.focused) ref.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [props.focused]);
  const connect = async (account?: string) => {
    setBusy(true);
    setError(null);
    const problem = await connectCard(card, props.status, account ? { account } : {});
    setBusy(false);
    if (problem) setError(problem);
  };
  const signedOut = card.app?.accounts.find((account) => account.signIn === "reconnect" || account.health === "credentials_rejected" || account.health === "forbidden") ?? card.app?.accounts[0];
  const working = busy || flow.status === "starting" || flow.status === "waiting";
  const line = flow.status === "waiting" ? "Finish in the window that opened" : flow.status === "failed" ? flow.error : error ?? (phone && (card.state === "connect" || card.state === "not_signed_in") ? "Sign in from your computer." : (props.line ?? cardLine(card)));
  const open = () => pushView({ kind: "detail", key: card.key });
  return (
    <div
      className={cn("group/card grid cursor-pointer grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-x-3 rounded-[14px] px-2 py-2 hover:bg-row-hover", (landed || props.focused) && "fresh-highlight")}
      data-card={card.key}
      data-state={working ? "signing-in" : card.state}
      data-testid="app-card"
      onClick={open}
      ref={ref}
    >
      <AppMark className="rounded-[10px]" icons={card.icons} size={40} slug={card.tile} />
      <button className="min-w-0 text-start outline-none" onClick={(event) => (event.stopPropagation(), open())} type="button">
        <span className="block truncate text-[15px] text-strong">{card.name}</span>
        <span
          className={cn("block truncate text-[13.5px]", flow.status === "failed" && !flow.quiet ? "text-destructive-foreground" : error ? "text-destructive-foreground" : "text-muted-foreground")}
          data-testid="app-card-line"
          title={line}
        >
          {done !== null && landed ? (
            <span className="enter-fade text-success-foreground">
              <CircleCheckIcon aria-hidden="true" className="enter-pop me-1 inline size-3.5 align-[-2px]" />
              {done.account ? done.account.label : "Connected"}
            </span>
          ) : (
            line
          )}
        </span>
      </button>
      <div className="flex shrink-0 items-center gap-1" onClick={(event) => event.stopPropagation()}>
        <EndControl card={card} connect={connect} flow={flow} onCancel={() => void cancel()} onShowWindow={showWindow} phone={phone} signedOut={signedOut?.id} working={working} />
      </div>
    </div>
  );
}

function EndControl(props: {
  readonly card: Card;
  readonly flow: ConnectFlow;
  readonly working: boolean;
  readonly phone: boolean;
  readonly signedOut: string | undefined;
  readonly connect: (account?: string) => Promise<void>;
  readonly onCancel: () => void;
  readonly onShowWindow: () => void;
}) {
  const { card, flow } = props;
  if (props.working) {
    return (
      <>
        <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground" data-testid="card-connecting">
          <Spinner className="size-3.5" /> <span className="max-sm:hidden">Connecting…</span>
        </span>
        {flow.status === "waiting" ? (
          <SmallButton data-testid="card-show-window" onClick={props.onShowWindow} variant="ghost">
            Show window
          </SmallButton>
        ) : null}
        <SmallButton data-testid="card-cancel" onClick={props.onCancel} variant="ghost">
          Cancel
        </SmallButton>
      </>
    );
  }
  if (flow.status === "failed" && (flow.action === "retry" || flow.code === "cancelled")) {
    return (
      <SmallButton
        className={PILL}
        data-testid="card-try-again"
        onClick={() => {
          if (card.app) resetConnectFlow(card.app);
          void props.connect();
        }}
        variant="ghost"
      >
        Try again
      </SmallButton>
    );
  }
  switch (card.state) {
    case "connected":
    case "no_sign_in":
      return (
        <span className="px-1 text-[14px] text-success-foreground" data-testid="app-connected">
          Connected
        </span>
      );
    case "signed_out":
      return props.phone ? null : (
        <SmallButton className={PILL} data-testid="card-sign-in-again" onClick={() => void props.connect(props.signedOut)} variant="ghost">
          Sign in again
        </SmallButton>
      );
    case "add":
      return (
        <SmallButton className={PILL} data-testid="card-add" onClick={() => void props.connect()} variant="ghost">
          Add
        </SmallButton>
      );
    case "connect":
    case "not_signed_in":
      return props.phone ? null : (
        <SmallButton aria-label={`Connect ${card.name}`} className={PILL} data-testid="card-connect" onClick={() => void props.connect()} variant="ghost">
          Connect
        </SmallButton>
      );
    default:
      return null;
  }
}
