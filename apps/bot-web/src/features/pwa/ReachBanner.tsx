/**
 * The honest offline banner on chat screens (docs/hld/phone-loop.md §5.4): which hop failed (this
 * device offline, the computer not answering at all while the saved app opened, or the server on
 * it down), and when a push just opened the app for a Bot that waits, "<Bot> is waiting on your
 * computer". Home, Settings and the connect page say the same through ConnectionNotice; this one
 * covers `/bots/…` and `/threads/…`, where there is no notice of its own. Nothing here offers an
 * answer: cards stay unanswerable until the computer is back, and nothing is queued.
 */
import { cn } from "@open-bots/bot-ui/lib/utils";
import { CloudOffIcon, HourglassIcon, RotateCwIcon, WifiOffIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useState } from "react";

import { ConnectAgain } from "../connection/ConnectAgain";
import { onMac, startFromDesktop } from "../connection/desktopStart";
import { useActiveServer, useOnline } from "../connection/health";
import { StartOpenBots } from "../connection/StartOpenBots";
import { CodeText, CommandLine, launcherCli } from "../connection/ui";
import { appSavedHere, publishReachCause, reachCause, reachCopy, reachState, reachPorts, readLastOpen, useAppReach, useOutageHealth, useServerRestarting, useServerStopping, useSteadyReason, type LastOpen } from "../../lib/reach";
import { useShell } from "../../app/shell/ShellContext";
import { useServerPort } from "../../connection/serverPort";

const CHAT_ROUTE = /^\/(bots\/[a-z0-9][a-z0-9-]*|threads\/[^/]+\/[^/]+)\/?$/;
const isLoopback = (hostname: string) => hostname === "127.0.0.1" || hostname === "localhost" || hostname === "[::1]";

/** The Bot a notification just opened this chat for (10 min), if it is this chat. */
function useWaitingName(pathname: string): string | null {
  const [note, setNote] = useState<LastOpen | null>(null);
  useEffect(() => {
    let cancelled = false;
    void readLastOpen().then((value) => {
      if (!cancelled) setNote(value);
    });
    return () => {
      cancelled = true;
    };
  }, [pathname]);
  if (note === null || note.kind === "test" || note.name === null) return null;
  return note.path.split("?")[0] === pathname ? note.name : null;
}

/**
 * The banner's room on <html> while it shows. `--reach-banner-h`: on phones the chat leaves that
 * much room above its first rows, which the banner would cover (QA v0.2 design note).
 * `--reach-banner-room`: on a computer the chat's scroll area starts below the banner, so no row
 * ever sits under it (the banner is 24px into the chat's top, under ChatHeader's -mb-6, plus 8px);
 * `data-reach-banner` fades that area's top edge in, as the header's own fade does without it.
 */
function useBannerSpace() {
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (node === null) return;
    const root = document.documentElement;
    const observer = new ResizeObserver(() => {
      const height = Math.ceil(node.getBoundingClientRect().height);
      root.style.setProperty("--reach-banner-h", `${height + 8}px`);
      root.style.setProperty("--reach-banner-room", `${height + 32}px`);
    });
    observer.observe(node);
    root.setAttribute("data-reach-banner", "");
    return () => {
      observer.disconnect();
      root.style.removeProperty("--reach-banner-h");
      root.style.removeProperty("--reach-banner-room");
      root.removeAttribute("data-reach-banner");
    };
  }, [node]);
  return setNode;
}

/** The chat pane's edges (the shell's main pane), so the banner centres over the chat, not the window beside a sidebar. */
function useMainPaneEdges(active: boolean): { readonly left: number; readonly right: number } | null {
  const [edges, setEdges] = useState<{ readonly left: number; readonly right: number } | null>(null);
  useEffect(() => {
    const main = active ? document.querySelector<HTMLElement>("[data-testid=main-pane]") : null;
    if (main === null) {
      setEdges(null);
      return;
    }
    const measure = () => {
      const rect = main.getBoundingClientRect();
      setEdges({ left: Math.round(rect.left), right: Math.round(window.innerWidth - rect.right) });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(main);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [active]);
  return edges;
}

export function ReachBanner() {
  const bannerRef = useBannerSpace();
  // The page the shell shows (a chat stays one under the Settings modal).
  const pathname = useShell().pathname;
  const onChat = CHAT_ROUTE.test(pathname);
  const { environment, health: current } = useActiveServer();
  const port = useServerPort(environment?.httpBaseUrl);
  // An outage reads as one, through the reconnect attempts inside it (calm-ui §6).
  const health = useOutageHealth(current);
  const online = useOnline();
  const serverDown = health.state === "server-down" || health.state === "offline";
  // Probed on every page while the server is down: a failed message's line and a toast anywhere
  // say the same cause as this banner (publishReachCause).
  const appReachable = useAppReach(online && serverDown);
  // "Restarting…" only on the launcher's word (it answers and brings the server back, or its last
  // word was "restart"), never a command to run then; a stop on purpose says so at once (Q-05).
  const restarting = useServerRestarting(serverDown, current.state === "connected" || current.state === "syncing");
  const local = isLoopback(window.location.hostname);
  const stopping = useServerStopping(health.state === "server-down");
  const now = reachState({ port, online, appReachable, serverDown: health.state === "server-down", restarting, stopping, local });
  // One reason at a time, held long enough to read; "the server isn't answering" waits for the probe
  // that can tell it from "the computer doesn't answer" (calm-ui §6).
  const state = useSteadyReason(now === "live" ? null : now, !(now === "server-down" && appReachable === null)) ?? "live";
  const cause = reachCause(state, local);
  // Before paint, so a failed line never shows another cause than this banner for a frame.
  useLayoutEffect(() => publishReachCause(cause), [cause]);
  const waiting = useWaitingName(pathname);
  const edges = useMainPaneEdges(onChat && state !== "live");
  if (!onChat || state === "live") return null;
  const copy = reachCopy(state, { local, waiting, saved: appSavedHere(), cli: launcherCli().cli, startable: startFromDesktop !== null, mac: onMac, ports: reachPorts(environment) });
  const Icon = state === "phone-offline" ? WifiOffIcon : waiting !== null ? HourglassIcon : state === "restarting" ? RotateCwIcon : CloudOffIcon;
  return (
    <div
      className="pointer-events-none fixed inset-x-0 top-[60px] z-40 flex justify-center px-3 max-md:top-[calc(env(safe-area-inset-top)+4rem)]"
      style={edges === null ? undefined : { left: edges.left, right: edges.right }}
    >
      <div
        className={cn("pointer-events-auto grid w-full max-w-md grid-cols-[auto_minmax(0,1fr)] gap-x-3 rounded-xl border border-border-soft bg-surface p-3.5 shadow-float", waiting !== null && "border-warning/40")}
        data-state={state}
        data-testid="reach-banner"
        ref={bannerRef}
        data-waiting={waiting !== null ? "" : undefined}
        role="status"
      >
        <Icon aria-hidden className={cn("mt-0.5 size-4", waiting !== null ? "text-warning" : "text-muted-foreground")} />
        <div className="min-w-0">
          <p className="text-13.5 font-medium text-strong max-md:text-15">{copy.title}</p>
          <p className="mt-0.5 text-12.5 text-muted-foreground max-md:text-14">
            <CodeText text={copy.body} />
          </p>
          {copy.command ? <CommandLine className="mt-2" command={copy.command} /> : null}
          {state === "launcher-unproved" ? <ConnectAgain className="mt-2" /> : null}
          {state === "computer-unreachable" && local ? <StartOpenBots className="mt-2" /> : null}
        </div>
      </div>
    </div>
  );
}
