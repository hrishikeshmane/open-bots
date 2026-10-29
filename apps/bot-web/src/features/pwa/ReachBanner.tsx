/**
 * The honest offline banner on chat screens (docs/hld/phone-loop.md §5.4): which hop failed (this
 * device offline, the computer not answering at all while the saved app opened, or the server on
 * it down), and when a push just opened the app for a Bot that waits, "<Bot> is waiting on your
 * computer". Home, Settings and the connect page say the same through ConnectionNotice; this one
 * covers `/bots/…` and `/threads/…`, where there is no notice of its own. Nothing here offers an
 * answer: cards stay unanswerable until the computer is back, and nothing is queued.
 */
import { cn } from "@open-bots/bot-ui/lib/utils";
import { CloudOffIcon, HourglassIcon, WifiOffIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { useActiveServer, useOnline } from "../connection/health";
import { CodeText, launcherCli } from "../connection/ui";
import { appSavedHere, reachCopy, reachState, readLastOpen, useAppReach, type LastOpen } from "../../lib/reach";
import { useShell } from "../../app/shell/ShellContext";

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
 * The banner's height as `--reach-banner-h` on <html> while it shows: on phones the chat leaves
 * that much room above its first rows, which the banner would cover (QA v0.2 design note).
 */
function useBannerSpace() {
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (node === null) return;
    const root = document.documentElement;
    const observer = new ResizeObserver(() => root.style.setProperty("--reach-banner-h", `${Math.ceil(node.getBoundingClientRect().height) + 8}px`));
    observer.observe(node);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--reach-banner-h");
    };
  }, [node]);
  return setNode;
}

export function ReachBanner() {
  const bannerRef = useBannerSpace();
  // The page the shell shows (a chat stays one under the Settings modal).
  const pathname = useShell().pathname;
  const onChat = CHAT_ROUTE.test(pathname);
  const { health } = useActiveServer();
  const online = useOnline();
  const serverDown = health.state === "server-down" || health.state === "offline";
  const appReachable = useAppReach(onChat && online && serverDown);
  const state = reachState({ online, appReachable, serverDown: health.state === "server-down" });
  const waiting = useWaitingName(pathname);
  if (!onChat || state === "live") return null;
  const copy = reachCopy(state, { local: isLoopback(window.location.hostname), waiting, saved: appSavedHere(), cli: launcherCli().cli });
  const Icon = state === "phone-offline" ? WifiOffIcon : waiting !== null ? HourglassIcon : CloudOffIcon;
  return (
    <div className="pointer-events-none fixed inset-x-0 top-[60px] z-40 flex justify-center px-3 max-md:top-[calc(env(safe-area-inset-top)+4rem)]">
      <div
        className={cn("pointer-events-auto grid w-full max-w-md grid-cols-[auto_minmax(0,1fr)] gap-x-3 rounded-xl border border-border-soft bg-surface p-3.5 shadow-float enter-drop", waiting !== null && "border-warning/40")}
        data-state={state}
        data-testid="reach-banner"
        ref={bannerRef}
        data-waiting={waiting !== null ? "" : undefined}
        role="status"
      >
        <Icon aria-hidden className={cn("mt-0.5 size-4", waiting !== null ? "text-warning" : "text-muted-foreground")} />
        <div className="min-w-0">
          <p className="text-[13.5px] font-medium text-strong max-md:text-[15px]">{copy.title}</p>
          <p className="mt-0.5 text-[12.5px] text-muted-foreground max-md:text-[14px]">
            <CodeText text={copy.body} />
          </p>
        </div>
      </div>
    </div>
  );
}
