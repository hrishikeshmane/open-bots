/**
 * App cards in a Bot's chat (docs/hld/connect-from-chat.md): a Bot asking for an app (its
 * `openbots-app` block), or a failed connector call whose app needs signing in again. The card
 * opens the owner's own grant editor for that one app (AppGrantDialog: read only to start, the
 * sandbox and an imported Bot's ceiling as on Bot settings → Apps), or the sign-in page. Apps not
 * running (still getting ready, turned off, or stopped): one tap starts them here (the card shows
 * how far). After a save the Bot's sessions restart (RC-02), so its next turn has the app;
 * Continue says so to it, and waits for that restart: the card reads "has Gmail" as soon as the
 * grant is in, and a message sent then ran without the app, or was cut off by the restart itself.
 * The block itself grants nothing.
 */
import { accessList, addAppErrorText, appsElsewhere, appsOffLine, appsSetupLine, canTurnOn, connectorApp, continueMessage, failedCallTitle, parseAppRequest, type AppRequestState } from "@open-bots/bot-kit/connectors";
import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import type { ToolClassName } from "@open-bots/bot-kit/control";
import { AppRequestCard, type AppRequestAction, type AppRequestCardProps } from "@open-bots/bot-ui/chat/AppRequestCard";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { botPath } from "../../app/shell/selection";

import { useIsPhoneCredential } from "../../connection/control";
import { restartBotSessions } from "../../lib/bots/sessions";
import { refreshCatalogFresh, refreshConnectors, turnOnApps, useExecutor } from "../../lib/connectors";
import { AppMark } from "../connectors/parts";
import { useConnectFlow } from "../connectors/useConnectFlow";
import { AppGrantDialog } from "./AppGrantDialog";
import type { AppChatContext } from "./appChat";

type AppRow = Extract<BotFeedRow, { kind: "app-request" | "app-attention" }>;

const CONTINUED = "openbots.appRequest.continued.v1:";
const continuedHere = (key: string) => {
  try {
    return window.sessionStorage.getItem(`${CONTINUED}${key}`) === "1";
  } catch {
    return false;
  }
};
const markContinued = (key: string) => {
  try {
    window.sessionStorage.setItem(`${CONTINUED}${key}`, "1");
  } catch {
    // private mode: the card just offers Continue again
  }
};

export function AppRequestRow(props: { readonly row: AppRow; readonly context: AppChatContext | null }) {
  const { row, context } = props;
  const navigate = useNavigate();
  const parsed = useMemo(() => (row.kind === "app-request" ? parseAppRequest(row.json) : null), [row]);
  const request = row.kind === "app-request" ? (parsed?.ok ? parsed.request : null) : { app: row.app, why: "", access: ["read"] as ReadonlyArray<ToolClassName> };
  const state: AppRequestState | null = request !== null && context !== null ? context.stateFor(request) : null;
  const app = state !== null && "app" in state ? state.app : null;
  const requirement = app?.requirements[0] ?? null;
  const flow = useConnectFlow(app, requirement?.name ?? null);
  const [dialog, setDialog] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ readonly waiting: number } | null>(null);
  // Save is under way: the grant may show already, the Bot's chat hasn't restarted yet.
  const [saving, setSaving] = useState(false);
  const [continued, setContinued] = useState(() => continuedHere(row.key));
  // Continue is for what this card did (its Save or its sign-in), never an app the Bot already had.
  const [signedInHere, setSignedInHere] = useState(false);
  const acted = saved !== null || signedInHere || saving;
  // Apps not running: one tap starts them right here (the launcher's route is computer only).
  const phone = useIsPhoneCredential();
  const executor = useExecutor();
  const executorStatus = "value" in executor ? executor.value : null;
  const [turning, setTurning] = useState(false);
  const turnOn = async () => {
    setTurning(true);
    setError(null);
    const result = await turnOnApps();
    setTurning(false);
    if (!result.ok) setError(addAppErrorText(result));
  };

  // A failed call: ask Executor afresh (past the launcher's cache) whether its app needs a sign-in.
  useEffect(() => {
    if (row.kind === "app-attention") void refreshCatalogFresh();
  }, [row.kind]);
  // Signed in: the catalog moves the app to connected.
  useEffect(() => {
    if (flow.flow.status !== "done") return;
    setSignedInHere(true);
    void refreshConnectors("catalog");
  }, [flow.flow.status]);

  const look = connectorApp(request?.app ?? (row.kind === "app-attention" ? row.app : "app"));
  const tile = { slug: look.slug, label: state?.label ?? look.label, icon: look.icon };
  // A handoff's run (or one nobody can attribute) can't ask for an app: nothing to open or save.
  if (row.kind === "app-request" && row.refused) {
    return <AppRequestCard actions={[]} app={tile} asks={null} invalid={row.refused} line="" subtitle="" title="" tone="blocked" why={null} />;
  }
  if (row.kind === "app-request" && parsed !== null && !parsed.ok) {
    return <AppRequestCard actions={[]} app={tile} asks={null} invalid={parsed.reason} line="" subtitle="" title="" tone="blocked" why={null} />;
  }
  if (request === null) return null;
  const botName = context?.botName ?? "This Bot";
  const why = row.kind === "app-request" && request.why ? { bot: botName, text: request.why } : null;
  const asks = row.kind === "app-request" ? `It asks to: ${accessList(request.access)}. Nothing is given until you choose it and save.` : null;
  const signInLabel = `Sign in with ${requirement?.providerName ?? tile.label}`;

  const doContinue = async (classes: ReadonlyArray<ToolClassName>) => {
    if (context === null) return;
    setBusy(true);
    setError(null);
    // Unless this card's own Save restarted the chat, it may still have to: it was busy then, or another tab
    // saved and its restart is on the way (it would cut the message off). Now, before the message starts its turn.
    if ((saved === null || saved.waiting > 0) && context.projectId !== null) {
      const report = await restartBotSessions({ environmentId: context.environmentId, projectId: context.projectId, slug: context.slug, homeThreadId: context.homeThreadId, homeOnly: true });
      if (report.waiting > 0 || report.failed > 0) {
        // Sent now it would be answered by the session from before, which has no app.
        setBusy(false);
        return setError(report.waiting > 0 ? `${botName} is still busy: press Continue once it's done.` : `${botName}'s chat couldn't start again with ${tile.label}: press Continue to try again.`);
      }
    }
    const sent = await context.send(continueMessage(tile.label, classes));
    setBusy(false);
    if (!sent) return setError("The message didn't go: send it yourself from the chat.");
    markContinued(row.key);
    setContinued(true);
  };

  const signIn: AppRequestAction | null =
    app !== null && requirement !== null
      ? flow.flow.status === "starting" || flow.flow.status === "waiting"
        ? { label: flow.flow.status === "starting" ? "Opening sign-in…" : "Finish signing in in the new tab", onClick: () => void flow.cancel(), tone: "secondary", busy: true, testId: "app-request-signing-in" }
        : { label: state?.kind === "reconnect" ? "Reconnect" : signInLabel, onClick: () => void flow.start(), tone: "primary", testId: state?.kind === "reconnect" ? "app-request-reconnect" : "app-request-sign-in" }
      : null;

  let view: Omit<AppRequestCardProps, "app" | "why" | "asks" | "error">;
  if (context === null) {
    view = { title: `${botName} asks for ${tile.label}`, subtitle: "Apps are given in a Bot's own chat", line: "Open the Bot's home chat to give it an app.", tone: "blocked", actions: [] };
  } else if (context.grantError !== null) {
    // A grant this tab couldn't read is never "none": nothing is offered until it can (review F1).
    view = { title: row.kind === "app-request" ? `${botName} asks for ${tile.label}` : `${tile.label} didn't answer`, subtitle: "Couldn't check your apps", line: `Couldn't read ${botName}'s apps just now (${context.grantError}). Reload to try again.`, tone: "blocked", actions: [] };
  } else if (state === null || context.loading) {
    view = { title: row.kind === "app-request" ? `${botName} asks for ${tile.label}` : `${tile.label} didn't answer`, subtitle: "Checking your apps…", line: "Checking what it can use…", tone: "ask", actions: [] };
  } else {
    // Under a failed call: what is wrong with its app (an app unknown here goes by its own name, not the Bot's word).
    const title = row.kind === "app-attention" ? failedCallTitle(state, state.kind === "unavailable" && state.unknown === true ? look.label : tile.label) : `${botName} asks for ${tile.label}`;
    switch (state.kind) {
      case "unsupported":
      case "unavailable":
      case "above-ceiling":
        view = {
          title: row.kind === "app-request" && state.kind === "unavailable" && state.unknown === true ? `${botName} asks for an app that isn't set up` : title,
          subtitle: row.kind === "app-attention" && state.kind === "unavailable" && state.addInExecutor ? "Add it on Connect apps first" : "Nothing to give here",
          line: state.line,
          tone: "blocked",
          actions: state.kind === "unavailable" && state.addInExecutor ? [{ label: "Open Connect apps", onClick: () => void navigate({ to: "/apps" }), tone: "secondary", testId: "app-request-open-apps" }] : [],
        };
        break;
      case "no-executor": {
        const openApps: AppRequestAction = { label: "Open Connect apps", onClick: () => void navigate({ to: "/apps" }), tone: phone || !canTurnOn(executorStatus) ? "secondary" : "ghost", testId: "app-request-open-apps" };
        const starting = turning || executorStatus?.turnOn?.state === "starting";
        const elsewhere = starting ? null : appsElsewhere(executorStatus);
        // Apps are on by default: getting ready, turned off by the owner (Turn on), or stopped (Start apps).
        const off = !starting && appsOffLine(executorStatus) !== null;
        const subtitle = starting ? (appsSetupLine(executorStatus) ?? "Getting apps ready…") : off ? "Apps are off" : "Apps aren't running";
        view = elsewhere !== null
          ? { title, subtitle: "Apps need another computer", line: elsewhere.line, tone: "blocked", actions: [{ ...openApps, tone: "secondary" }] }
          : phone
          ? { title, subtitle, line: starting ? state.line : `${state.line} ${off ? "Turn them on" : "Start them"} from your computer.`, tone: "blocked", actions: [] }
          : {
              title,
              subtitle,
              line: state.line,
              tone: "blocked",
              actions: canTurnOn(executorStatus) || starting ? [{ label: starting ? "Getting apps ready…" : off ? "Turn on" : "Start apps", onClick: () => void turnOn(), tone: "primary", busy: starting, testId: "app-request-turn-on" }, openApps] : [openApps],
            };
        break;
      }
      case "grant":
        // Given here, less than it asked for: it can go on with that, and its message says what it got.
        if ((acted || continued) && state.classes.length > 0 && state.signedIn) {
          view = {
            title: `${botName} has ${tile.label}`,
            subtitle: continued ? "Told the Bot to go on" : saved !== null && saved.waiting > 0 ? "It picks the app up once its chat is quiet" : "You gave part of what it asked for",
            line: state.line,
            tone: "done",
            actions: [
              ...(continued ? [] : [{ label: "Continue", onClick: () => void doContinue(state.classes), tone: "primary" as const, busy: busy || saving, testId: "app-request-continue" }]),
              { label: "Give more…", onClick: () => setDialog(true), tone: "ghost", testId: "app-request-give" },
            ],
          };
          break;
        }
        view = {
          title,
          subtitle: "Only you can give a Bot an app",
          line: state.line,
          notes: state.notes,
          tone: "ask",
          actions: [
            { label: `Give ${botName} ${tile.label}…`, onClick: () => setDialog(true), tone: "primary", testId: "app-request-give" },
            { label: "Open its apps", onClick: () => void navigate({ to: botPath(context.slug, "apps") }), tone: "ghost", testId: "app-request-settings" },
          ],
        };
        break;
      case "sign-in":
      case "reconnect":
        view = {
          title,
          subtitle: state.kind === "reconnect" ? "Sign in again on the sign-in page; OpenBots never sees your password" : "Sign in on the sign-in page; OpenBots never sees your password",
          line: flow.flow.status === "failed" ? flow.flow.error : state.line,
          tone: "attention",
          actions: signIn ? [signIn] : [],
        };
        break;
      case "granted":
        view = {
          title: row.kind === "app-attention" ? `${tile.label} is signed in` : `${botName} has ${tile.label}`,
          subtitle: continued ? "Told the Bot to go on" : !acted ? "Nothing to do here" : saved !== null && saved.waiting > 0 ? "It picks the app up once its chat is quiet" : "Its next turn starts with the app",
          line: state.line,
          tone: "done",
          actions: continued || !acted ? [] : [{ label: "Continue", onClick: () => void doContinue(state.classes), tone: "primary", busy: busy || saving, testId: "app-request-continue" }],
        };
        break;
    }
  }

  return (
    <>
      <AppRequestCard {...view} app={tile} asks={view.tone === "ask" ? asks : null} error={error} mark={<AppMark className="rounded-[12px]" icons={app?.icons} size={44} slug={tile.slug} />} verified={app?.copiedFrom != null} why={why} />
      {context !== null && state?.kind === "grant" ? (
        <AppGrantDialog
          app={state.app}
          botName={botName}
          context={context}
          onOpenChange={setDialog}
          onSaving={setSaving}
          onSaved={(report) => {
            setSaving(false);
            setSaved(report);
            setDialog(false);
          }}
          open={dialog}
          signedIn={state.signedIn}
          wants={request.access}
        />
      ) : null}
    </>
  );
}
