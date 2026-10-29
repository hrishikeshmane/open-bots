/**
 * The panel's Screen (shell design §5 row 3; T3's ThreadPreviewMiniPlayer frame, adapted: its
 * source is T3's browser atoms, ours the launcher's stream). Hidden when the install has no launcher
 * computer. A 16:10 frame, `{Name}'s screen · {status}` under it:
 *   live      view-only frames at ≤2 a second, only while the frame and the tab are visible
 *             (IntersectionObserver + visibilitychange), on the one stream per Bot the Computer page
 *             also uses (./screen); a green dot top-right
 *   paused    on a card: the last frame with a "Needs you" chip
 *   on, idle  the last frame dimmed to 60%; with none yet, "Nothing on screen"
 *   off       a flat frame, "Computer is off"
 * A click in any state opens the Computer page. Phones never stream: the last frame this tab saw, or
 * one still fetched once. `data-frames` counts the frames painted (QA).
 */
import { useAtomValue } from "@effect/atom-react";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useNavigate } from "@tanstack/react-router";
import { MonitorOffIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { DetailsSectionProps } from "../../app/registry/types";
import { useShell } from "../../app/shell/ShellContext";
import { t3 } from "../../connection/client";
import { launcherControlClient } from "../../connection/control";
import { useLauncherComputer } from "../../connection/launcherComputer";
import { useComputerCanOperate } from "./canOperate";
import { computerStatus } from "./computerStatus";
import { screenHub } from "./screen";
import { browserZone, useMinuteNow } from "./ui";
import type { DetailsBot } from "./useDetailsBot";
import { useSelectedBot } from "./useSelectedBot";

/** The panel's frame rate: at most this many frames a second. */
export const PANEL_FPS = 2;

export type ScreenState = "live" | "paused" | "idle" | "off";

/** Whether the frame and the tab can be seen right now. */
export function useSeen(element: Element | null): boolean {
  const [inView, setInView] = useState(false);
  const [tabVisible, setTabVisible] = useState(() => typeof document === "undefined" || document.visibilityState !== "hidden");
  useEffect(() => {
    const onVisibility = () => setTabVisible(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);
  useEffect(() => {
    if (element === null) return;
    if (typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => setInView(entries.some((entry) => entry.isIntersecting)));
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return inView && tabVisible;
}

export function ScreenSection(props: DetailsSectionProps) {
  const state = useSelectedBot(props.selection);
  if (state.status !== "ready") return null;
  return <ScreenPreview bot={state.bot} key={state.bot.slug} />;
}

function ScreenPreview(props: { readonly bot: DetailsBot }) {
  const { bot } = props;
  const navigate = useNavigate();
  const phone = useShell().mode === "phone";
  const nowMs = useMinuteNow();
  const computer = useLauncherComputer(bot.slug, { fast: false });
  const chat = useAtomValue(t3.thread.chatOutlineAtom(bot.environmentId, bot.homeThread?.id ?? null));
  const status = computerStatus(computer, chat, { nowMs, timeZone: browserZone() });
  const info = computer.status === "ready" || computer.status === "error" ? computer.info : null;
  const screen: ScreenState = info === null || !info.enabled ? "off" : info.running && status.waiting ? "paused" : info.running || info.controller === "you" ? "live" : "idle";
  const [frame, setFrame] = useState<HTMLElement | null>(null);
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  const seen = useSeen(frame);
  const [frames, setFrames] = useState(0);
  const [painted, setPainted] = useState(false);
  const streaming = screen === "live" && seen && !phone;
  // The Computer page's rule (one stream per Bot: the first subscriber's value is the stream's).
  const canOperate = useComputerCanOperate();

  // The last frame, at once: paused, idle, a phone, or live before the stream's first frame.
  useEffect(() => {
    if (canvas === null || screen === "off") return;
    const last = screenHub.lastFrame(bot.slug);
    const painter = t3.computer.framePainter(canvas, () => setPainted(true));
    if (last !== null) painter.paint(last);
    else if (phone && screen !== "idle") {
      // A phone's one still (never a stream): the current frame, asked once.
      const control = launcherControlClient();
      const ask = new AbortController();
      void control?.computer.frame(bot.slug, -1, { signal: ask.signal }).then((result) => {
        if (!result.ok || result.value === null) return;
        const jpeg = result.value.jpeg.buffer.slice(result.value.jpeg.byteOffset, result.value.jpeg.byteOffset + result.value.jpeg.byteLength) as ArrayBuffer;
        screenHub.remember(bot.slug, jpeg);
        painter.paint(jpeg.slice(0));
      });
      return () => {
        ask.abort();
        painter.stop();
      };
    }
    return () => painter.stop();
  }, [canvas, screen, phone, bot.slug]);

  // Live: subscribe at ≤2 fps while seen; leaving view or a hidden tab unsubscribes (the stream stops with its last subscriber).
  const counted = useRef(0);
  useEffect(() => {
    const control = launcherControlClient();
    if (!streaming || canvas === null || control === null) return;
    const painter = t3.computer.framePainter(canvas, () => setPainted(true));
    const { unsubscribe } = screenHub.subscribe(control, bot.slug, canOperate, {
      fps: PANEL_FPS,
      onFrame: (jpeg) => {
        painter.paint(jpeg);
        counted.current += 1;
        setFrames(counted.current);
      },
    });
    return () => {
      unsubscribe();
      painter.stop();
    };
  }, [streaming, canvas, bot.slug, canOperate]);

  if (!status.available || computer.status === "loading") return null;
  const caption = `${bot.name}'s screen · ${status.text}`;
  return (
    <section aria-label={`${bot.name}'s screen`} className="grid gap-2 px-3 sm:px-4" data-testid="details-screen">
      <button
        aria-label={`Open ${bot.name}'s screen`}
        className={cn(
          "relative aspect-[16/10] w-full overflow-hidden rounded-xl bg-control text-start shadow-[inset_0_0_0_1px_var(--border-soft)] outline-none focus-visible:ring-2 focus-visible:ring-ring",
          screen !== "off" && "bg-computer-bg",
        )}
        data-frames={frames}
        data-state={screen}
        data-streaming={streaming || undefined}
        data-testid="screen-frame"
        onClick={() => void navigate({ to: "/bots/$slug/computer", params: { slug: bot.slug } })}
        ref={setFrame}
        type="button"
      >
        {screen === "off" ? (
          <span className="absolute inset-0 grid place-items-center content-center gap-1.5 text-xs text-muted-foreground">
            <MonitorOffIcon aria-hidden="true" className="size-5" />
            Computer is off
          </span>
        ) : (
          <>
            <canvas aria-hidden="true" className={cn("block size-full object-contain", !painted && "opacity-0", painted && screen === "idle" && "opacity-60")} ref={setCanvas} />
            {!painted ? <span className="absolute inset-0 grid place-items-center text-xs text-computer-muted">Nothing on screen</span> : null}
            {screen === "live" ? <span aria-hidden="true" className="absolute end-2 top-2 size-2 rounded-full bg-success motion-safe:animate-status-pulse" data-testid="screen-live" /> : null}
            {screen === "paused" ? (
              <span className="absolute start-2 bottom-2 inline-flex h-6 items-center gap-1.5 rounded-full bg-surface px-2.5 text-xs font-medium text-warning-foreground shadow-float" data-testid="screen-needs-you">
                <span aria-hidden="true" className="size-1.5 rounded-full bg-warning" />
                Needs you
              </span>
            ) : null}
          </>
        )}
      </button>
      <p className="truncate text-xs text-muted-foreground" data-testid="screen-caption" title={caption}>
        {caption}
      </p>
    </section>
  );
}
