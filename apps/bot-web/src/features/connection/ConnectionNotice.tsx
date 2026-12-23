import { Button } from "@open-bots/bot-ui/components/button";
import { EmptyState } from "@open-bots/bot-ui/components/empty-state";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { CloudOffIcon, KeyRoundIcon, PlugZapIcon, RotateCwIcon, WifiOffIcon } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { t3 } from "../../connection/client";
import { useShell } from "../../app/shell/ShellContext";
import { useServerPort } from "../../connection/serverPort";
import { runCommand } from "../../lib/commands";
import { appSavedHere, launcherTrouble, reachCause, reachCopy, reachPorts, useAppReach, useOutageHealth, useServerRestarting, useServerStopping, useSteadyReason } from "../../lib/reach";
import { ConnectAgain } from "./ConnectAgain";
import { ConnectBrowser } from "./ConnectBrowser";
import { onMac, startFromDesktop } from "./desktopStart";
import { dropHeldWords } from "../../connection/heldWords";
import { useSignedOutShown } from "./signedOut";
import { StartOpenBots } from "./StartOpenBots";
import { useActiveServer } from "./health";
import { CodeText, CommandLine, CONNECT_THIS_BROWSER, launcherCli, PASTE_A_LINK, PHONE_TAP } from "./ui";

/** One connection problem, said once: its words and its one action. Rendered as a card or a full page. */
interface Notice {
  readonly state: string;
  readonly icon: ReactNode;
  readonly title: string;
  /** The card's body: the sentence, and the command to run where there is one. */
  readonly body: ReactNode;
  /** The full page's one sentence (no command block: the page's action leads to it). */
  readonly line: ReactNode;
  readonly action: ReactNode;
}

/**
 * The active server's connection problem, with what to do about it: nothing when connected
 * (or still connecting). Server down, not authorized, refused, offline, or no server at all.
 * `variant="page"`: Home's calm full page (bot-ui EmptyState), else a card above a page.
 */
export function ConnectionNotice(props: { readonly className?: string; readonly showNone?: boolean; readonly variant?: "card" | "page" }) {
  const { environment, health: current } = useActiveServer();
  const { pathname } = useShell();
  // An outage reads as one, through the reconnect attempts inside it (calm-ui §6).
  const health = useOutageHealth(current);
  const { cli, pairCommand } = launcherCli();
  // The server is down: is the computer answering at all? (No: the service worker opened a saved copy.)
  const appReachable = useAppReach(health.state === "server-down");
  // The launcher says it brings the server back: "Restarting…", and no command (qa-fresh Q-05).
  const restarting = useServerRestarting(health.state === "server-down", current.state === "connected" || current.state === "syncing");
  const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(window.location.hostname);
  // Stopped on purpose, on this computer: it isn't running, though its page still answers a moment.
  const stopped = useServerStopping(health.state === "server-down") && loopback;
  const quiet = health.state === "connected" || health.state === "connecting" || health.state === "syncing" || (health.state === "none" && !props.showNone);
  const port = useServerPort(environment?.httpBaseUrl);
  const now = quiet
    ? null
    : health.state === "server-down" && port === "taken"
      ? "port-taken"
      : health.state === "server-down" && restarting && (appReachable !== false || loopback)
        ? "restarting"
        : health.state === "server-down" && (appReachable === false || stopped)
          ? "computer-unreachable"
          : ((health.state === "server-down" ? launcherTrouble({ appReachable, port }) : null) ?? health.state);
  // One reason at a time, held long enough to read; "unreachable" waits for the probe that can tell
  // it from "OpenBots isn't running" (calm-ui §6).
  const reason = useSteadyReason(now, !(now === "server-down" && appReachable === null));
  if (reason === null) return null;
  const pill = props.variant === "page" ? "rounded-full px-4" : "";
  const notice = ((): Notice | null => {
    if (reason === "restarting") {
      const copy = reachCopy("restarting", { local: loopback, waiting: null });
      return { state: "restarting", icon: <RotateCwIcon />, title: copy.title, body: copy.body, line: copy.body, action: null };
    }
    if (reason === "launcher-unproved") {
      const copy = reachCopy(reason, { local: loopback, waiting: null, cli, ports: reachPorts(environment) });
      const text = <CodeText text={copy.body} />;
      const action = (
        <>
          <CommandLine className="w-full max-w-md" command={copy.command!} />
          {props.variant === "page" ? <ConnectBrowser command={pairCommand} /> : pathname === "/connect" ? null : <ConnectAgain />}
        </>
      );
      return { state: reason, icon: <KeyRoundIcon />, title: copy.title, body: text, line: text, action };
    }
    if (reason === "port-taken" || reason === "launcher-silent") {
      const copy = reachCopy(reason, { local: loopback, waiting: null, cli, ports: reachPorts(environment) });
      const text = <CodeText text={copy.body} />;
      return { state: reason, icon: <PlugZapIcon />, title: copy.title, body: text, line: text, action: copy.command ? <CommandLine className="w-full max-w-md" command={copy.command} /> : null };
    }
    if (reason === "computer-unreachable") {
      const copy = reachCopy("computer-unreachable", { local: loopback, waiting: null, saved: appSavedHere(), cli, startable: startFromDesktop !== null, mac: onMac });
      const text = <CodeText text={copy.body} />;
      // Start in the OpenBots app; else the command, with Copy. Either way the page reconnects by itself.
      const action = loopback && startFromDesktop !== null ? <StartOpenBots /> : copy.command ? <CommandLine className="w-full max-w-md" command={copy.command} /> : null;
      return { state: "computer-unreachable", icon: <CloudOffIcon />, title: copy.title, body: text, line: text, action };
    }
    switch (reason) {
      case "none":
        return props.variant === "page"
          ? {
              state: "none",
              icon: <PlugZapIcon />,
              title: CONNECT_THIS_BROWSER,
              body: null,
              line: "This browser isn't connected to OpenBots yet.",
              action: (
                <>
                  <ConnectBrowser command={pairCommand} />
                  <Button className={cn(PHONE_TAP, pill)} data-testid="connect-paste-link" render={<Link to="/connect" />} size="sm" variant="ghost">
                    {PASTE_A_LINK}
                  </Button>
                </>
              ),
            }
          : {
              state: "none",
              icon: <PlugZapIcon />,
              title: CONNECT_THIS_BROWSER,
              body: (
                <>
                  On your computer, this prints a link that connects this browser:
                  <CommandLine className="mt-2 max-w-md" command={pairCommand} />
                </>
              ),
              line: null,
              action: (
                <Button className={cn(PHONE_TAP, pill)} data-testid="connect-paste-link" render={<Link to="/connect" />} size="sm" variant="outline">
                  {PASTE_A_LINK}
                </Button>
              ),
            };
      case "server-down": {
        const detail = <span title={health.rawDetail ?? undefined}>{health.detail ?? "It does not answer."}</span>;
        const retrying = health.retryAt !== null ? " OpenBots keeps retrying." : "";
        return {
          state: "server-down",
          icon: <CloudOffIcon />,
          title: reachCause("server-down", loopback)!,
          body: (
            <>
              {detail}
              {retrying}
              <CommandLine className="mt-2 max-w-md" command={`${cli} status`} />
            </>
          ),
          line: (
            <>
              {detail}
              {retrying}
            </>
          ),
          action: environment ? (
            <Button className={cn(PHONE_TAP, pill)} onClick={() => void runCommand(t3.servers.retry, environment.environmentId)} size="sm" variant={props.variant === "page" ? "default" : "outline"}>
              Retry now
            </Button>
          ) : null,
        };
      }
      case "unauthorized":
        return {
          state: "unauthorized",
          icon: <KeyRoundIcon />,
          title: "This browser was signed out",
          body: (
            <>
              OpenBots on your computer doesn't let this browser in any more. Connect it again with a new link.
              <CommandLine className="mt-2 max-w-md" command={pairCommand} />
            </>
          ),
          line: "OpenBots on your computer doesn't let this browser in any more. Connect it again.",
          action:
            props.variant === "page" ? (
              <>
                <ConnectBrowser command={pairCommand} />
                <Button className={cn(PHONE_TAP, pill)} data-testid="connect-paste-link" render={<Link to="/connect" />} size="sm" variant="ghost">
                  {PASTE_A_LINK}
                </Button>
              </>
            ) : (
              <Button className={cn(PHONE_TAP, pill)} render={<Link to="/connect" />} size="sm" variant="outline">
                Connect again
              </Button>
            ),
        };
      case "blocked": {
        const detail = <span title={health.rawDetail ?? undefined}>{health.detail ?? "Check the server address and version."}</span>;
        return {
          state: "blocked",
          icon: <KeyRoundIcon />,
          title: "The server refused the connection",
          body: detail,
          line: detail,
          action: (
            <Button className={cn(PHONE_TAP, pill)} render={<Link to="/connect" />} size="sm" variant={props.variant === "page" ? "default" : "outline"}>
              Manage servers
            </Button>
          ),
        };
      }
      case "offline":
        return { state: "offline", icon: <WifiOffIcon />, title: "You're offline", body: "OpenBots reconnects when the network is back.", line: "OpenBots reconnects when the network is back.", action: null };
      default:
        return null;
    }
  })();
  if (notice === null) return null;
  if (props.variant === "page") {
    return <EmptyState action={notice.action ?? undefined} className={props.className} data-state={notice.state} data-testid="connection-notice" line={notice.line} role="status" title={notice.title} />;
  }
  return (
    <div
      className={cn("grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 rounded-xl border border-border-soft bg-surface p-4 shadow-card", props.className)}
      data-state={notice.state}
      data-testid="connection-notice"
      role="status"
    >
      <span className="mt-0.5 text-muted-foreground [&_svg]:size-4">{notice.icon}</span>
      <div className="grid min-w-0 gap-2">
        <div>
          <p className="text-13.5 font-medium text-strong max-md:text-15">{notice.title}</p>
          <div className="mt-0.5 text-12.5 text-muted-foreground max-md:text-14">{notice.body}</div>
        </div>
        {notice.action ? <div className="flex flex-wrap items-center gap-2">{notice.action}</div> : null}
      </div>
    </div>
  );
}

/**
 * A browser the server stops accepting while it is open (signed out from another device, Settings ›
 * Computer › Sign out others) says so at once, over the whole window, as a reload would (qa-fresh
 * Q-06): the roster, the chat and their buttons go, the way to connect again stays. The app behind
 * is inert, so nothing in it can be typed into or tapped. Not over /connect, where another server
 * can be picked; gone by itself once the browser is connected again.
 */
export function SignedOutScreen() {
  const shown = useSignedOutShown();
  useEffect(() => {
    if (!shown) return;
    const app = document.getElementById("root");
    app?.setAttribute("inert", "");
    // Typed between the sign-out (./keptData dropped what was held then) and this screen.
    dropHeldWords();
    return () => app?.removeAttribute("inert");
  }, [shown]);
  if (!shown) return null;
  return createPortal(
    <div className="enter-fade fixed inset-0 z-[70] flex flex-col overflow-y-auto overscroll-contain bg-canvas pt-[env(safe-area-inset-top,0px)] pb-[env(safe-area-inset-bottom,0px)]" data-testid="signed-out">
      <ConnectionNotice className="flex-1" variant="page" />
    </div>,
    document.body,
  );
}
