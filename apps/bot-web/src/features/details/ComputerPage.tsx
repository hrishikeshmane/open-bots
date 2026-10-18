/**
 * `/bots/:slug/computer` (mockup `.computer`): the Bot's browser, live. T3's server browser
 * streams the home thread's tab (JPEG frames over `/api/preview-stream`); you watch, and can take
 * control (pointer, wheel, keys) and give it back. Below: what the Bot did in it (its preview tool
 * calls) and why it stopped. With no tab, or a server without a server browser, it says so; it
 * never draws a stand-in screen.
 */
import { useAtomValue } from "@effect/atom-react";
import { computerSteps, siteOf } from "@open-bots/bot-kit/chat";
import { relativeAt } from "@open-bots/bot-kit/routines";
import { BotAvatar } from "@open-bots/bot-ui/avatar/BotAvatar";
import { cn } from "@open-bots/bot-ui/lib/utils";
import type { ComputerStreamClient, ComputerStreamControl, ComputerTabView, EnvironmentId } from "@open-bots/t3-adapter";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { HandIcon, KeyboardIcon, XIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type WheelEvent } from "react";

import { t3 } from "../../connection/client";
import { useBotBrowser } from "../connection/launcher";
import { appAtomRegistry } from "../../lib/atomRegistry";
import { useJumpToCard } from "./RoutinesSection";
import { useDetailsBot, type DetailsBot } from "./useDetailsBot";
import { browserZone, useMinuteNow } from "./ui";

const modifiersOf = (event: { readonly altKey: boolean; readonly ctrlKey: boolean; readonly metaKey: boolean; readonly shiftKey: boolean }) =>
  (event.altKey ? 1 : 0) | (event.ctrlKey ? 2 : 0) | (event.metaKey ? 4 : 0) | (event.shiftKey ? 8 : 0);
const BUTTONS = ["left", "middle", "right"] as const;

interface StreamState {
  readonly connected: boolean;
  readonly viewport: { readonly width: number; readonly height: number } | null;
  readonly control: ComputerStreamControl | null;
  readonly painted: boolean;
  readonly gone: boolean;
  readonly hostSetup: { readonly message: string; readonly command: string } | null;
  /** Which stream this state came from: a passive (watch) one never reports operable control. */
  readonly interactive: boolean;
}

const IDLE_STREAM: StreamState = { connected: false, viewport: null, control: null, painted: false, gone: false, hostSetup: null, interactive: false };

/** Connects to a server tab while mounted; reconnects with a fresh ticket when refused. */
function useStream(environmentId: EnvironmentId, threadId: string, tab: ComputerTabView | null, interactive: boolean, canvas: HTMLCanvasElement | null) {
  const accessAtom = t3.computer.streamAccessAtom(environmentId);
  const access = useAtomValue(accessAtom);
  const [state, setState] = useState<StreamState>(IDLE_STREAM);
  const client = useRef<ComputerStreamClient | null>(null);
  const tabId = tab?.runtime === "server" ? tab.tabId : null;
  const ticket = access.status === "ready" ? access.access : null;
  const paintedTab = useRef<string | null>(null);
  useEffect(() => {
    // Switching watch ↔ control on the same tab keeps its last frame on the canvas.
    const keepFrame = tabId !== null && paintedTab.current === tabId;
    setState((current) => ({ ...IDLE_STREAM, interactive, painted: keepFrame && current.painted }));
    if (tabId === null || ticket === null || canvas === null) return;
    paintedTab.current = tabId;
    const painter = t3.computer.framePainter(canvas, () => setState((current) => (current.painted ? current : { ...current, painted: true })));
    const box = canvas.parentElement?.getBoundingClientRect();
    const scale = window.devicePixelRatio || 1;
    const stream = t3.computer.connectStream(
      ticket,
      { threadId, tabId, maxWidth: Math.min(2560, Math.round((box?.width ?? 1100) * scale)), maxHeight: Math.min(1600, Math.round((box?.height ?? 700) * scale) || 1600), interactive },
      {
        onFrame: (jpeg) => painter.paint(jpeg),
        onViewport: (viewport) => setState((current) => ({ ...current, viewport })),
        onControl: (control) => setState((current) => ({ ...current, control })),
        onConnectedChange: (connected) => setState((current) => ({ ...current, connected })),
        onUnauthorized: () => appAtomRegistry.refresh(accessAtom),
        onGone: () => setState((current) => ({ ...current, gone: true })),
        onHostSetup: (setup) => setState((current) => ({ ...current, hostSetup: { message: setup.message, command: setup.command } })),
      },
    );
    client.current = stream;
    return () => {
      stream.stop();
      painter.stop();
      client.current = null;
    };
  }, [tabId, ticket, interactive, threadId, canvas, accessAtom]);
  return { state, client, accessError: access.status === "error" ? access.error : null };
}

/** The chip; it agrees with the caption (a refused take shows as watch-only, not "Paused"). */
function controlChip(state: StreamState, tab: ComputerTabView | null, waiting: boolean, refused: boolean): { readonly text: string; readonly tone: "live" | "you" | "idle" } {
  if (tab === null) return { text: "Idle", tone: "idle" };
  if (state.control?.controller === "you") return { text: "You have control", tone: "you" };
  if (refused) return { text: "Watch only", tone: "idle" };
  if (waiting) return { text: "Paused", tone: "idle" };
  if (!state.connected) return { text: "Connecting…", tone: "idle" };
  if (state.control?.controller === "agent") return { text: "Working", tone: "live" };
  if (state.control?.controller === "another-viewer") return { text: "Someone else has control", tone: "idle" };
  return { text: "Watching", tone: "idle" };
}

function Computer(props: { readonly bot: DetailsBot }) {
  const { bot } = props;
  const navigate = useNavigate();
  const nowMs = useMinuteNow();
  const threadId = bot.homeThread?.id ?? null;
  const computer = useAtomValue(t3.computer.computerAtom(bot.environmentId, threadId));
  const chat = useAtomValue(t3.thread.chatOutlineAtom(bot.environmentId, threadId));
  const tab = computer.tabs.find((candidate) => candidate.runtime === "server") ?? null;
  const desktopTab = tab === null ? (computer.tabs[0] ?? null) : null;
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  const [wantControl, setWantControl] = useState(false);
  const { state, client, accessError } = useStream(bot.environmentId, threadId ?? "", tab, wantControl, canvas);
  const keyboard = useRef<HTMLTextAreaElement>(null);
  const jump = useJumpToCard(bot);
  const close = useCallback(() => void navigate({ to: "/bots/$slug", params: { slug: bot.slug } }), [navigate, bot.slug]);
  const youHaveControl = state.control?.controller === "you";

  // Watching uses a passive stream (it never grabs control); asking for control reconnects as an
  // interactive viewer, which T3 grants at once when nobody drives, else we ask for it.
  const [refused, setRefused] = useState(false);
  useEffect(() => {
    // Only the interactive stream's control counts (the passive one's can linger a render).
    if (!wantControl || !state.control || !state.interactive) return;
    if (!state.control.canOperate) {
      setRefused(true);
      setWantControl(false);
      return;
    }
    if (state.control.controller !== "you") client.current?.send({ type: "takeControl" });
  }, [wantControl, state.control, state.interactive, client]);

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && !youHaveControl) close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close, youHaveControl]);

  const pending = [...(chat?.pending.approvals ?? []), ...(chat?.pending.questions ?? [])].toSorted((a, b) => a.createdAt.localeCompare(b.createdAt));
  const waiting = pending.length > 0;
  // Bots get no browser in this version (the launcher's agentBrowser): the page says so plainly, as
  // the details pane and the chat header do, and promises nothing.
  const notYet = useBotBrowser().allowed === false;
  const chip = notYet ? { text: "Not available yet", tone: "idle" as const } : controlChip(state, tab, waiting, refused);
  const steps = computerSteps(chat?.items ?? [], { timeZone: browserZone(), limit: 6 });
  const site = tab ? (siteOf(tab.url) ?? tab.title) : null;

  const toPage = (event: { readonly clientX: number; readonly clientY: number }) => {
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const width = state.viewport?.width ?? canvas.width;
    const height = state.viewport?.height ?? canvas.height;
    return { x: Math.round(((event.clientX - rect.left) * width) / rect.width), y: Math.round(((event.clientY - rect.top) * height) / rect.height) };
  };
  const pointer = (action: "move" | "down" | "up") => (event: PointerEvent<HTMLCanvasElement>) => {
    if (!youHaveControl) return;
    if (action === "down") event.currentTarget.focus();
    const { x, y } = toPage(event);
    client.current?.send({ type: "mouse", action, x, y, button: action === "move" ? "none" : (BUTTONS[event.button] ?? "left"), buttons: event.buttons, clickCount: Math.max(1, event.detail), modifiers: modifiersOf(event) });
  };
  const wheel = (event: WheelEvent<HTMLCanvasElement>) => {
    if (!youHaveControl) return;
    const { x, y } = toPage(event);
    client.current?.send({ type: "wheel", x, y, deltaX: event.deltaX, deltaY: event.deltaY, modifiers: modifiersOf(event) });
  };
  const key = (action: "down" | "up") => (event: KeyboardEvent<HTMLElement>) => {
    if (!youHaveControl) return;
    event.preventDefault();
    const printable = event.key.length === 1 && !event.ctrlKey && !event.metaKey;
    client.current?.send({ type: "key", action, key: event.key, code: event.code, keyCode: event.keyCode, ...(printable && action === "down" ? { text: event.key } : {}), modifiers: modifiersOf(event) });
  };

  // Not yet: the screen says it, once (QA-015: one empty message, not three).
  const caption = notYet
    ? null
    : !threadId
    ? "This Bot has no home chat yet."
    : computer.status === "unsupported"
      ? "This server has no browser, so there is no computer to watch."
      : state.hostSetup
        ? state.hostSetup.message
        : refused
          ? "This browser's pairing can watch but not take control (it lacks the preview:operate scope). Pair again with a fresh link to drive."
          : waiting
          ? `Paused ${relativeAt(pending[0]!.createdAt, { nowMs, timeZone: browserZone() }).replace(/^today /, "")} — needs you.`
          : tab
            ? youHaveControl
              ? `You're driving ${site ?? "the browser"}. ${bot.name} waits until you give it back.`
              : chat?.activity.working
                ? `${bot.name} is using ${site ?? "its browser"}.`
                : `Open on ${site ?? "a blank tab"}.`
            : desktopTab
              ? "This tab is open in another window; watch it there."
              : // The screen itself says nothing is on it: one empty message, not three (QA-015).
                null;

  return (
    <section aria-label={`${bot.name}'s computer`} className="fixed inset-0 z-60 flex flex-col bg-computer-bg text-computer-fg" data-state={notYet ? "not-yet" : tab ? (youHaveControl ? "control" : "watching") : computer.status === "unsupported" ? "unsupported" : "empty"} data-testid="computer-view">
      <div className="flex items-center gap-2.5 px-4 pt-[calc(env(safe-area-inset-top)+12px)] pb-3">
        <button aria-label="Close" className="grid size-10 place-items-center rounded-full bg-computer-glass max-md:size-11" data-testid="computer-close" onClick={close} type="button">
          <XIcon className="size-5" />
        </button>
        <span className="inline-flex h-10 min-w-0 items-center gap-2 rounded-full bg-computer-glass ps-2 pe-3.5 text-[15px] font-semibold">
          <BotAvatar color={bot.color} shape={bot.shape} size={26} />
          <span className="truncate">{bot.name}</span>
        </span>
        <span className="ms-auto flex items-center gap-2">
          <span className="inline-flex h-7 items-center gap-1.5 rounded-full bg-computer-glass px-2.5 text-[12.5px] text-computer-log" data-testid="computer-chip">
            <span aria-hidden="true" className={cn("size-1.5 rounded-full", chip.tone === "live" ? "bg-success" : chip.tone === "you" ? "bg-warning" : "bg-computer-faint")} />
            {chip.text}
          </span>
          {youHaveControl ? (
            <button aria-label="Keyboard" className="grid size-10 place-items-center rounded-full bg-computer-glass max-md:size-11" onClick={() => keyboard.current?.focus()} type="button">
              <KeyboardIcon className="size-5" />
            </button>
          ) : null}
        </span>
      </div>
      <div className="grid min-h-0 place-items-center px-0 pt-2 pb-5 md:px-4">
        {tab && !state.gone && !notYet ? (
          <div
            className="relative w-full max-w-[1100px] overflow-hidden bg-computer-glass md:rounded-lg"
            style={{ aspectRatio: state.viewport ? `${state.viewport.width} / ${state.viewport.height}` : "16 / 10", maxHeight: "62dvh" }}
          >
            <canvas
              aria-label={site ? `${bot.name}'s browser on ${site}` : `${bot.name}'s browser`}
              className={cn("block size-full object-contain outline-none", youHaveControl ? "cursor-default" : "cursor-not-allowed", !state.painted && "opacity-0")}
              data-testid="computer-screen"
              onContextMenu={(event) => youHaveControl && event.preventDefault()}
              onKeyDown={key("down")}
              onKeyUp={key("up")}
              onPointerDown={pointer("down")}
              onPointerMove={pointer("move")}
              onPointerUp={pointer("up")}
              onWheel={wheel}
              ref={setCanvas}
              tabIndex={0}
            />
            {!state.painted ? <p className="absolute inset-0 grid place-items-center text-[13px] text-computer-muted">{accessError ? `Can't connect: ${accessError}` : "Connecting to the browser…"}</p> : null}
          </div>
        ) : (
          <div className="grid aspect-[16/10] w-full max-w-[1100px] place-items-center px-8 text-center text-[13.5px] text-computer-muted md:rounded-lg md:border md:border-computer-glass" data-testid="computer-empty">
            <p className="max-w-sm">
              {notYet
                ? "Not available yet: Bots don't get a web browser in this version, since the server's browser can't be kept apart from your own signed-in sites."
                : computer.status === "unsupported"
                ? "This server has no browser."
                : state.gone
                  ? "The browser tab closed."
                  : desktopTab
                    ? `Open in another window: ${siteOf(desktopTab.url) ?? "a tab"}`
                    : `Nothing on screen. When ${bot.name} needs a website, it opens it here.`}
            </p>
          </div>
        )}
      </div>
      {steps.length > 0 ? (
        <ol className="mx-auto grid w-full max-w-[1100px] gap-2 px-5 text-[13.5px] text-computer-log" data-testid="computer-log">
          {steps.map((step) => (
            <li className={cn("flex gap-3", step.failed && "text-computer-muted line-through decoration-computer-faint")} key={step.id}>
              <time className="w-16 shrink-0 text-computer-faint tabular-nums">{step.time?.replace(/\s?[AP]M$/, "")}</time>
              {step.text}
              {step.running ? "…" : ""}
            </li>
          ))}
        </ol>
      ) : tab && !state.gone ? (
        // Only with a browser open: with nothing on screen the screen already says so.
        <p className="mx-auto w-full max-w-[1100px] px-5 text-[13.5px] text-computer-faint" data-testid="computer-log-empty">
          No steps yet. What {bot.name} does in its browser shows here.
        </p>
      ) : null}
      <div className="mt-auto flex flex-col items-center gap-2.5 px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+24px)]">
        {caption ? (
          <p className="m-0 max-w-md text-center text-[13px] text-computer-muted" data-testid="computer-caption">
            {caption}
          </p>
        ) : null}
        {state.hostSetup ? <code className="rounded-md bg-computer-glass px-2.5 py-1 font-mono text-[12px] text-computer-fg">{state.hostSetup.command}</code> : null}
        <div className="flex flex-wrap justify-center gap-2">
          {waiting ? (
            <button
              className="inline-flex h-11 items-center gap-2 rounded-full bg-computer-glass px-5 text-[15px] font-semibold"
              data-testid="computer-open-card"
              onClick={() => void jump(pending[0]!.requestId)}
              type="button"
            >
              Open the card
            </button>
          ) : null}
          {refused && !youHaveControl ? (
            // /pair takes a link's token; /connect is where a fresh link goes in.
            <Link className="inline-flex h-11 items-center gap-2 rounded-full bg-computer-fg px-5 text-[15px] font-semibold text-computer-bg" data-testid="computer-pair-again" to="/connect">
              Pair again
            </Link>
          ) : tab && !state.gone && state.connected ? (
            youHaveControl ? (
              <button
                className="inline-flex h-11 items-center gap-2 rounded-full bg-computer-glass px-5 text-[15px] font-semibold"
                data-testid="computer-release"
                onClick={() => {
                  client.current?.send({ type: "releaseControl" });
                  setWantControl(false);
                }}
                type="button"
              >
                Give back control
              </button>
            ) : (
              <button
                className="inline-flex h-11 items-center gap-2 rounded-full bg-computer-fg px-5 text-[15px] font-semibold text-computer-bg disabled:opacity-50"
                data-testid="computer-take"
                disabled={wantControl}
                onClick={() => {
                  setRefused(false);
                  setWantControl(true);
                }}
                type="button"
              >
                <HandIcon className="size-4" />
                {wantControl ? "Taking control…" : "Take control"}
              </button>
            )
          ) : null}
        </div>
      </div>
      {youHaveControl ? (
        <textarea
          aria-label="Type into the browser"
          className="sr-only"
          onInput={(event) => {
            const text = event.currentTarget.value;
            if (text) client.current?.send({ type: "text", text });
            event.currentTarget.value = "";
          }}
          onKeyDown={(event) => {
            if (["Enter", "Backspace", "Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Escape", "Delete"].includes(event.key)) key("down")(event);
          }}
          onKeyUp={(event) => {
            if (["Enter", "Backspace", "Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Escape", "Delete"].includes(event.key)) key("up")(event);
          }}
          ref={keyboard}
        />
      ) : null}
    </section>
  );
}

export function ComputerPage() {
  const { slug } = useParams({ strict: false }) as { slug: string };
  const state = useDetailsBot(slug);
  if (state.status !== "ready") {
    return (
      <section className="fixed inset-0 z-60 grid place-items-center bg-computer-bg text-[13.5px] text-computer-muted" data-testid="computer-view">
        {state.status === "loading" ? "Loading…" : state.status === "no-server" ? "Connect a server first." : state.status === "unpaired" ? "Pair with this server's launcher first." : `There is no Bot called “${slug}” on this server.`}
      </section>
    );
  }
  return <Computer bot={state.bot} />;
}
