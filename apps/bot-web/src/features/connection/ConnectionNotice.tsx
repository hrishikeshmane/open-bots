import { Button } from "@open-bots/bot-ui/components/button";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { CloudOffIcon, KeyRoundIcon, PlugZapIcon, WifiOffIcon } from "lucide-react";

import { t3 } from "../../connection/client";
import { runCommand } from "../../lib/commands";
import { appSavedHere, reachCopy, useAppReach } from "../../lib/reach";
import { shortHostLabel, useActiveServer } from "./health";
import { CodeText, CommandLine, launcherCli, PHONE_TAP } from "./ui";

/**
 * The active server's connection problem, with what to do about it: nothing when connected
 * (or still connecting). Server down, not authorized, refused, offline, or no server at all.
 */
export function ConnectionNotice(props: { readonly className?: string; readonly showNone?: boolean }) {
  const { environment, health } = useActiveServer();
  const { cli, pairCommand, openCommand } = launcherCli();
  // The server is down: is the computer answering at all? (No: the service worker opened a saved copy.)
  const appReachable = useAppReach(health.state === "server-down");
  if (health.state === "connected" || health.state === "connecting" || health.state === "syncing") return null;
  if (health.state === "none" && !props.showNone) return null;
  const shell = (icon: React.ReactNode, title: string, body: React.ReactNode, actions: React.ReactNode) => (
    <div
      className={cn("grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 rounded-xl border border-border-soft bg-surface p-4 shadow-card", props.className)}
      data-state={health.state}
      data-testid="connection-notice"
      role="status"
    >
      <span className="mt-0.5 text-muted-foreground [&_svg]:size-4">{icon}</span>
      <div className="grid min-w-0 gap-2">
        <div>
          <p className="text-[13.5px] font-medium text-strong max-md:text-[15px]">{title}</p>
          <div className="mt-0.5 text-[12.5px] text-muted-foreground max-md:text-[14px]">{body}</div>
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
    </div>
  );
  if (health.state === "server-down" && appReachable === false) {
    const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(window.location.hostname);
    const copy = reachCopy("computer-unreachable", { local: loopback, waiting: null, saved: appSavedHere(), cli });
    return (
      <div
        className={cn("grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 rounded-xl border border-border-soft bg-surface p-4 shadow-card", props.className)}
        data-state="computer-unreachable"
        data-testid="connection-notice"
        role="status"
      >
        <span className="mt-0.5 text-muted-foreground [&_svg]:size-4">
          <CloudOffIcon />
        </span>
        <div className="grid min-w-0 gap-2">
          <p className="text-[13.5px] font-medium text-strong max-md:text-[15px]">{copy.title}</p>
          <p className="-mt-1.5 text-[12.5px] text-muted-foreground max-md:text-[14px]">
            <CodeText text={copy.body} />
          </p>
        </div>
      </div>
    );
  }
  switch (health.state) {
    case "none":
      return shell(
        <PlugZapIcon />,
        "No server yet",
        <>
          OpenBots runs on a server you control. On it, this opens a paired link in your browser:
          <CommandLine className="mt-2 max-w-md" command={openCommand} />
        </>,
        <Button render={<Link to="/connect" />} size="sm">
          Connect a server
        </Button>,
      );
    case "server-down":
      return shell(
        <CloudOffIcon />,
        `${environment ? shortHostLabel(environment.label) : "The server"} is unreachable`,
        <>
          <span title={health.rawDetail ?? undefined}>{health.detail ?? "It does not answer."}</span> {health.retryAt !== null ? "OpenBots keeps retrying." : ""}
          <CommandLine className="mt-2 max-w-md" command={`${cli} status`} />
        </>,
        environment ? (
          <Button className={PHONE_TAP} onClick={() => void runCommand(t3.servers.retry, environment.environmentId)} size="sm" variant="outline">
            Retry now
          </Button>
        ) : null,
      );
    case "unauthorized":
      return shell(
        <KeyRoundIcon />,
        "This browser is no longer authorized",
        <>
          The server rejected the saved credentials (revoked or expired). Pair again with a fresh link.
          <CommandLine className="mt-2 max-w-md" command={pairCommand} />
        </>,
        <Button render={<Link to="/connect" />} size="sm" variant="outline">
          Pair again
        </Button>,
      );
    case "blocked":
      return shell(
        <KeyRoundIcon />,
        "The server refused the connection",
        <span title={health.rawDetail ?? undefined}>{health.detail ?? "Check the server URL and version."}</span>,
        <Button render={<Link to="/connect" />} size="sm" variant="outline">
          Manage servers
        </Button>,
      );
    case "offline":
      return shell(<WifiOffIcon />, "You're offline", "OpenBots reconnects as soon as the network is back.", null);
  }
}
