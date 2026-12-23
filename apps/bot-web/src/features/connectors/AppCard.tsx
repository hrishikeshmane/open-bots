/**
 * One app card (docs/design/apps-v2.md §1.1, Grok's Connect Apps row, 66px on its pitch): a 40px
 * logo, the name, one line, one end control. The card opens the app's detail; the end control does
 * its own thing: Connect (adds the app if it isn't yet, then signs in), Add, Connected (green
 * words), Sign in again, Try again, or Cancel while signing in, when the line says what is going on
 * ("Finish in the window that opened": tap it to see that window again). Each state replaces the
 * last in place (`Crossfade`): one pill width, one line, so nothing in the row moves.
 * `line` replaces the card's own line (Manage's "alex@example.com · 12 actions").
 */
import { addAppErrorText, appsSetupLine, CANCEL_FAILED_LINE, cardLine, entrySignIn, signInMethods, type AppCard as Card } from "@open-bots/bot-kit/connectors";
import type { ExecutorStatus } from "@open-bots/bot-kit/control";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { CheckIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useIsPhoneCredential } from "../../connection/control";
import { addCardApp } from "./appsModel";
import { pushView } from "./dialogStore";
import { AppMark, Crossfade, SmallButton } from "./parts";
import { openSignInPopup, resetConnectFlow, startAppConnect, useConnectFlow, type ConnectFlow } from "./useConnectFlow";
import { scrollTravel } from "@open-bots/bot-ui/lib/inputModality";

/** What a card's Connect does: add it when needed, then sign in (a popup opened during the click). */
export async function connectCard(card: Card, status: ExecutorStatus | null, { account, cancelled = () => false }: { readonly account?: string; /** Cancel was pressed while the app is still being added. */ readonly cancelled?: () => boolean } = {}): Promise<string | null> {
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
    if (app === null || app.requirements.length === 0 || added.value.setUp || cancelled()) {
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

/**
 * Grok's grey pill (97 × 26, 13px): one width for Connect, Add, Try again and Cancel. Below md it
 * is 44px tall (SmallButton's phone size, said again in this same argument: bot-ui's cn lets a
 * later plain `h-[26px]` replace SmallButton's own `touch:h-11`, QA Q-17), still 97 wide.
 */
const PILL = "h-[26px] min-w-[97px] rounded-full bg-control px-3 text-13 font-normal before:rounded-full [:hover,[data-pressed]]:bg-[color-mix(in_srgb,var(--control),var(--foreground)_7%)] sm:h-[26px] sm:text-13 touch:h-11 max-md:px-4 max-md:text-15";

/** What a card shows, by its sign-in flow first (it knows sooner than the catalog does), then its state. */
export type CardEnd = "connect" | "add" | "sign-in-again" | "cancel" | "try-again" | "connected" | "none";
/** `opening` with `text`: apps are being set up first (the first Connect), and how far that is. */
export type CardLine = { readonly face: "line" | "error" | "quiet-error"; readonly text: string } | { readonly face: "opening"; readonly text?: string } | { readonly face: "waiting" } | { readonly face: "done"; readonly label: string };

export function cardFaces(input: { readonly card: Card; readonly flow: ConnectFlow; readonly busy: boolean; readonly error: string | null; readonly phone: boolean; readonly line?: string | undefined; readonly status?: ExecutorStatus | null }): { readonly end: CardEnd; readonly line: CardLine } {
  const { card, flow, phone } = input;
  // A first Connect sets apps up before it can sign in (QA Q-12): the card says how far, not just "Connecting…".
  const settingUp = input.busy && input.status !== undefined && !(input.status?.configured === true && input.status.reachable);
  if (settingUp) return { end: "cancel", line: { face: "opening", text: appsSetupLine(input.status ?? null) ?? "Getting apps ready…" } };
  if (input.busy || flow.status === "starting") return { end: "cancel", line: { face: "opening" } };
  if (flow.status === "waiting") return { end: "cancel", line: flow.cancelFailed ? { face: "error", text: CANCEL_FAILED_LINE } : { face: "waiting" } };
  // Signed in: Connected now, before the catalog read again says so.
  if (flow.status === "done") return { end: "connected", line: { face: "done", label: flow.account?.label ?? "Connected" } };
  if (flow.status === "failed") return { end: flow.action === "retry" || flow.code === "cancelled" ? "try-again" : endOf(card, phone), line: { face: flow.quiet ? "quiet-error" : "error", text: flow.error } };
  if (input.error) return { end: endOf(card, phone), line: { face: "error", text: input.error } };
  const signInHere = phone && (card.state === "connect" || card.state === "not_signed_in");
  return { end: endOf(card, phone), line: { face: "line", text: signInHere ? "Sign in from your computer." : (input.line ?? cardLine(card)) } };
}

function endOf(card: Card, phone: boolean): CardEnd {
  switch (card.state) {
    case "connected":
    case "no_sign_in":
      return "connected";
    case "signed_out":
      return phone ? "none" : "sign-in-again";
    case "add":
      return "add";
    case "connect":
    case "not_signed_in":
      return phone ? "none" : "connect";
    default:
      return "none";
  }
}

export function AppCardView(props: { readonly card: Card; readonly status: ExecutorStatus | null; readonly focused?: boolean; readonly line?: string }) {
  const { card } = props;
  const phone = useIsPhoneCredential();
  const requirement = card.app?.requirements[0] ?? null;
  const { flow, cancel, showWindow } = useConnectFlow(card.app, requirement?.name ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (props.focused) ref.current?.scrollIntoView({ block: "center", behavior: scrollTravel() });
  }, [props.focused]);
  // Which press of Connect is on: Cancel, before there is a sign-in to cancel, ends it here.
  const press = useRef(0);
  const connect = async (account?: string) => {
    const mine = ++press.current;
    const cancelled = () => press.current !== mine;
    setBusy(true);
    setError(null);
    const problem = await connectCard(card, props.status, { cancelled, ...(account ? { account } : {}) });
    if (cancelled()) return;
    setBusy(false);
    if (problem) setError(problem);
  };
  const stop = () => {
    press.current += 1;
    setBusy(false);
    void cancel();
  };
  const signedOut = card.app?.accounts.find((account) => account.signIn === "reconnect" || account.health === "credentials_rejected" || account.health === "forbidden") ?? card.app?.accounts[0];
  const faces = cardFaces({ card, flow, busy, error, phone, line: props.line, status: props.status });
  const working = faces.end === "cancel";
  const open = () => pushView({ kind: "detail", key: card.key });
  const end = (() => {
    switch (faces.end) {
      case "cancel":
        return (
          <SmallButton className={PILL} data-testid="card-cancel" onClick={stop} variant="ghost">
            Cancel
          </SmallButton>
        );
      case "try-again":
        return (
          <SmallButton
            className={PILL}
            data-testid="card-try-again"
            onClick={() => {
              if (card.app) resetConnectFlow(card.app);
              void connect();
            }}
            variant="ghost"
          >
            Try again
          </SmallButton>
        );
      case "connected":
        return (
          <span className="text-13 text-success-foreground" data-testid="app-connected">
            Connected
          </span>
        );
      case "sign-in-again":
        return (
          <SmallButton className={PILL} data-testid="card-sign-in-again" onClick={() => void connect(signedOut?.id)} variant="ghost">
            Sign in again
          </SmallButton>
        );
      case "add":
        return (
          <SmallButton className={PILL} data-testid="card-add" onClick={() => void connect()} variant="ghost">
            Add
          </SmallButton>
        );
      case "connect":
        return (
          <SmallButton aria-label={`Connect ${card.name}`} className={PILL} data-testid="card-connect" onClick={() => void connect()} variant="ghost">
            Connect
          </SmallButton>
        );
      default:
        return null;
    }
  })();
  return (
    <div
      className={cn("group/card grid cursor-pointer grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-x-2.5 rounded-[12px] px-2.5 py-[13px] hover:bg-foreground/[0.035]", props.focused && "fresh-highlight")}
      data-card={card.key}
      data-state={working ? "signing-in" : card.state}
      data-testid="app-card"
      onClick={open}
      ref={ref}
    >
      <AppMark className="rounded-[10px]" icons={card.icons} size={40} slug={card.tile} />
      <div className="min-w-0">
        <button className="block w-full truncate text-start text-14 leading-5 text-strong outline-none focus-visible:underline" onClick={(event) => (event.stopPropagation(), open())} type="button">
          {card.name}
        </button>
        <Crossfade className="min-w-0 text-14 leading-5" face={faces.line.face} faceClassName="min-w-0 truncate">
          <Line line={faces.line} onShowWindow={showWindow} />
        </Crossfade>
      </div>
      {/* The widest state sets the slot (Cancel and Connect share a width): a state change moves nothing beside it.
          One takes the other's place under the pointer, so a double-click's second press is dropped. */}
      <div className="flex min-w-[97px] shrink-0 justify-end" onClick={(event) => event.stopPropagation()} onClickCapture={(event) => event.detail > 1 && event.stopPropagation()}>
        <Crossfade className="justify-items-end" face={faces.end}>
          {end}
        </Crossfade>
      </div>
    </div>
  );
}

function Line(props: { readonly line: CardLine; readonly onShowWindow: () => void }) {
  const { line } = props;
  switch (line.face) {
    case "opening":
      return (
        <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground" data-testid="card-connecting">
          <Spinner className="size-3.5 shrink-0" />
          <span className="truncate" data-testid="app-card-line">
            {line.text ?? "Connecting…"}
          </span>
        </span>
      );
    case "waiting":
      return (
        <button
          className="flex w-full min-w-0 items-center gap-1.5 text-start text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground"
          data-testid="card-show-window"
          onClick={(event) => (event.stopPropagation(), props.onShowWindow())}
          title="Show the sign-in window"
          type="button"
        >
          <Spinner className="size-3.5 shrink-0" data-testid="card-connecting" />
          <span className="truncate underline-offset-2 [button:hover>&]:underline" data-testid="app-card-line">
            Finish in the window that opened
          </span>
        </button>
      );
    case "done":
      return (
        <span className="flex min-w-0 items-center gap-1 text-success-foreground" data-testid="app-card-line">
          <CheckIcon aria-hidden="true" className="enter-pop size-3.5 shrink-0" />
          <span className="truncate">{line.label}</span>
        </span>
      );
    default:
      return (
        <span className={cn("block truncate", line.face === "error" ? "text-destructive-foreground" : "text-muted-foreground")} data-testid="app-card-line" title={line.text}>
          {line.text}
        </span>
      );
  }
}
