/**
 * `/bots/:slug/computer` (mockup `.computer`; Details › Computer): the Bot's own browser, live. It
 * runs on the launcher's computer apart from your own browser and your other Bots
 * (docs/hld/computer-use.md); frames, Take over and the steps come from the launcher's routes
 * (connection/launcherComputer). You watch, take over (to sign in, solve a check or pay; the Bot
 * waits and sees nothing meanwhile; it works before the Bot's first page too: the browser starts)
 * and give it back. While you hold it: an address field, and closing a tab a page opened (the tab
 * strip shows when there is more than one). Below: what the Bot did, the On/Off switch, Downloads
 * (saved into the Bot's folder only by you), the sites it may open without asking, the sites it is
 * signed in to and Sign out of every site. It never draws a stand-in screen.
 */
import { formatClock, siteOf } from "@open-bots/bot-kit/chat";
import { relativeAt } from "@open-bots/bot-kit/routines";
import type { ComputerInfo } from "@open-bots/bot-kit/control";
import { BotAvatar } from "@open-bots/bot-ui/avatar/BotAvatar";
import { Switch } from "@open-bots/bot-ui/components/switch";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useNavigate, useParams } from "@tanstack/react-router";
import { HandIcon, KeyboardIcon, XIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { CodeText } from "../connection/ui";
import { ComputerAddress } from "./ComputerAddress";
import { ComputerDownloads } from "./ComputerDownloads";
import { ComputerSites, SignOutConfirm } from "./ComputerSites";
import { ComputerTabs } from "./ComputerTabs";
import { startFailedText, TEXT_KEYS, useComputerLive, type StreamState } from "./computerLive";
import { useJumpToCard } from "./RoutinesSection";
import { unshownBotLine, useDetailsBot, type DetailsBot } from "./useDetailsBot";
import { RetryBotRead } from "./useSelectedBot";
import { browserZone, useMinuteNow } from "./ui";

import { COMPUTER_HELP } from "./computerStatus";

export { COMPUTER_HELP };

/** The chip; it agrees with the caption ("Working" only while the Bot's turn runs). */
function chipOf(info: ComputerInfo | null, state: StreamState, youHaveControl: boolean, waiting: boolean, loading: boolean, working: boolean): { readonly text: string; readonly tone: "live" | "you" | "idle" } {
  if (loading) return { text: "Checking…", tone: "idle" };
  if (info === null) return { text: "Not available", tone: "idle" };
  if (!info.enabled) return { text: "Off", tone: "idle" };
  if (youHaveControl) return { text: "You have control", tone: "you" };
  if (!info.running) return { text: "Idle", tone: "idle" };
  if (waiting) return { text: "Paused", tone: "idle" };
  if (!state.connected) return { text: "Connecting…", tone: "idle" };
  if (!working) return { text: "Idle", tone: "idle" };
  return { text: "Working", tone: "live" };
}

const isoOf = (value: number | string | null): string | null => (typeof value === "number" ? (Number.isFinite(value) ? new Date(value).toISOString() : null) : value);

function Computer(props: { readonly bot: DetailsBot }) {
  const { bot } = props;
  const navigate = useNavigate();
  const nowMs = useMinuteNow();
  const live = useComputerLive(bot);
  const { computer, info, chat, phone, canOperate, open, stream: state, youHaveControl, taking, starting, switching, signingOut, pending, waiting, sites, rules } = live;
  const keyboard = useRef<HTMLTextAreaElement>(null);
  const jump = useJumpToCard(bot);
  const close = useCallback(() => void navigate({ to: "/bots/$slug", params: { slug: bot.slug } }), [navigate, bot.slug]);
  const [confirmSignOut, setConfirmSignOut] = useState(false);

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && !youHaveControl) close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close, youHaveControl]);

  const loading = computer.status === "loading";
  const chip = chipOf(info, state, youHaveControl, waiting, loading, chat?.activity.working === true);
  const site = info?.site ?? siteOf(info?.url ?? null);
  const steps = (info?.steps ?? [])
    .filter((step) => step.text !== null)
    .slice(-6)
    .map((step, index) => ({ key: `${String(step.ts)}:${index}`, time: formatClock(isoOf(step.ts), undefined, browserZone()), text: step.text!, refused: step.decision === "refused" || step.decision === "denied" }));
  const signOut = async (forgetSites: boolean) => {
    await live.signOut(forgetSites);
    setConfirmSignOut(false);
  };

  const caption = loading || info === null || !info.enabled
    ? null
    : youHaveControl
      ? `You're using the computer. ${bot.name} waits until you give it back.`
      : waiting
        ? `Paused ${relativeAt(pending[0]!.createdAt, { nowMs, timeZone: browserZone() }).replace(/^today /, "")}. Needs you.`
        : open
          ? chat?.activity.working
            ? `${bot.name} is using ${site ?? "its browser"}.`
            : `Open on ${site ?? "a blank page"}.`
          : null;

  return (
    <section
      aria-label={`${bot.name}'s computer`}
      className="fixed inset-0 z-60 flex flex-col overflow-y-auto bg-computer-bg text-computer-fg"
      data-state={loading ? "loading" : info === null ? "unavailable" : !info.enabled ? "off" : open ? (youHaveControl ? "control" : "watching") : "empty"}
      data-testid="computer-view"
    >
      <div className="flex shrink-0 items-center gap-2.5 px-4 pt-[calc(env(safe-area-inset-top)+12px)] pb-3">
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
      <div className="grid shrink-0 place-items-center px-0 pt-2 pb-5 md:px-4">
        {open ? <ComputerTabs canOperate={canOperate} holding={youHaveControl} onClose={(tabId) => void live.tabInput({ type: "closeTab", tabId })} onView={(tabId) => void live.tabInput({ type: "viewTab", tabId })} tabs={info?.tabs ?? []} /> : null}
        {open && youHaveControl && canOperate ? (
          <div className="w-full max-w-[1100px] px-4 pb-2 md:px-0">
            <ComputerAddress onOpen={(url) => live.post({ type: "navigate", url })} url={info?.tabs.find((tab) => tab.viewing)?.url ?? info?.url ?? null} />
          </div>
        ) : null}
        {open ? (
          <div
            className="relative w-full max-w-[1100px] overflow-hidden bg-computer-glass md:rounded-lg"
            style={{ aspectRatio: state.viewport ? `${state.viewport.width} / ${state.viewport.height}` : "16 / 10", maxHeight: "62dvh" }}
          >
            <canvas
              aria-label={site ? `${bot.name}'s browser on ${site}` : `${bot.name}'s browser`}
              className={cn("block size-full object-contain outline-none", youHaveControl ? "cursor-default" : "cursor-not-allowed", !state.painted && "opacity-0")}
              data-testid="computer-screen"
              {...live.canvasProps}
            />
            {!state.painted ? <p className="absolute inset-0 grid place-items-center text-[13px] text-computer-muted">Connecting to the browser…</p> : null}
          </div>
        ) : (
          <div className="grid aspect-[16/10] max-h-[40dvh] w-full max-w-[1100px] place-items-center px-8 text-center text-[13.5px] text-computer-muted md:rounded-lg md:border md:border-computer-glass" data-testid="computer-empty">
            <p className="max-w-sm">
              {loading
                ? "Checking…"
                : computer.status === "unavailable" || computer.status === "no-launcher"
                  ? "There's no browser for Bots on this computer yet."
                  : info === null
                    ? `Can't reach the computer right now${computer.status === "error" ? `: ${computer.error}` : "."}`
                    : !info.enabled
                      ? `The computer is off for ${bot.name}. Turn it on to let ${bot.name} use a browser of its own.`
                      : starting || youHaveControl
                        ? "Starting the browser…"
                        : info.unready !== null
                          ? <CodeText text={info.unready.message} />
                          : live.startError !== null
                            ? startFailedText(live.startError)
                        : `Nothing on screen. When ${bot.name} needs a website, it opens it here. To open one yourself, take over.`}
            </p>
          </div>
        )}
      </div>
      {steps.length > 0 ? (
        <ol className="mx-auto grid w-full max-w-[1100px] shrink-0 gap-2 px-5 text-[13.5px] text-computer-log" data-testid="computer-log">
          {steps.map((step) => (
            <li className={cn("flex gap-3", step.refused && "text-computer-muted")} key={step.key}>
              <time className="w-16 shrink-0 text-computer-faint tabular-nums">{step.time?.replace(/\s?[AP]M$/, "")}</time>
              {step.text}
            </li>
          ))}
        </ol>
      ) : null}
      <div className="mt-auto flex flex-col items-center gap-2.5 px-4 pt-3 pb-4">
        {caption ? (
          <p className="m-0 max-w-md text-center text-[13px] text-computer-muted" data-testid="computer-caption">
            {caption}
          </p>
        ) : null}
        <div className="flex flex-wrap justify-center gap-2">
          {waiting ? (
            <button className="inline-flex h-11 items-center gap-2 rounded-full bg-computer-glass px-5 text-[15px] font-semibold" data-testid="computer-open-card" onClick={() => void jump(pending[0]!.requestId)} type="button">
              Open the card
            </button>
          ) : null}
          {youHaveControl ? (
            <button className="inline-flex h-11 items-center gap-2 rounded-full bg-computer-fg px-5 text-[15px] font-semibold text-computer-bg" data-testid="computer-release" onClick={live.giveBack} type="button">
              Give back
            </button>
          ) : info?.enabled && (!open || state.connected) ? (
            // Whenever the computer is on, also before the browser runs: taking over starts it.
            <button
              className="inline-flex h-11 items-center gap-2 rounded-full bg-computer-fg px-5 text-[15px] font-semibold text-computer-bg disabled:opacity-50"
              data-state={starting ? "starting" : taking ? "taking" : "idle"}
              data-testid="computer-take"
              disabled={taking || starting || !canOperate || (!open && info.unready !== null)}
              onClick={() => void live.takeOver()}
              title={canOperate ? undefined : "Connect this phone again to take over."}
              type="button"
            >
              <HandIcon className="size-4" />
              {starting ? "Starting the browser…" : taking ? "Taking over…" : "Take over"}
            </button>
          ) : null}
        </div>
      </div>
      {info !== null ? (
        <div className="mx-auto grid w-full max-w-md gap-3 px-5 pt-2 pb-[calc(env(safe-area-inset-bottom)+24px)] text-[13px] text-computer-muted" data-testid="computer-settings">
          <label className="flex min-h-11 items-center justify-between gap-3 text-[14px] text-computer-fg">
            <span>Computer</span>
            <Switch
              aria-label={`${bot.name}'s computer`}
              // The page is dark in both themes: the switch takes the page's colours, not the theme's.
              className="data-checked:bg-computer-fg data-unchecked:bg-computer-glass [&_[data-slot=switch-thumb]]:bg-computer-bg [&[data-unchecked]_[data-slot=switch-thumb]]:bg-computer-muted"
              checked={info.enabled}
              data-testid="computer-switch"
              disabled={phone || switching}
              onCheckedChange={(checked) => void live.setEnabled(checked)}
            />
          </label>
          {phone ? <p className="m-0 -mt-2 text-[12px] text-computer-faint">Turn it on or off on your computer.</p> : null}
          <ComputerDownloads canOperate={canOperate} downloads={info.downloads} onDelete={live.deleteDownload} onSave={live.saveDownload} />
          <ComputerSites onRemove={rules.revoke} sites={sites} />
          {info.enabled && info.signedIn.length > 0 ? (
            <div className="grid gap-1.5" data-testid="computer-signed-in">
              <p className="m-0">Signed in to {info.signedIn.join(", ")}</p>
              {confirmSignOut ? (
                <SignOutConfirm botName={bot.name} busy={signingOut} onCancel={() => setConfirmSignOut(false)} onConfirm={(forget) => void signOut(forget)} sites={sites.length} />
              ) : (
                <button className="h-9 justify-self-start rounded-full bg-computer-glass px-3 text-computer-fg disabled:opacity-50 max-md:h-11" data-testid="computer-sign-out" disabled={!canOperate} onClick={() => setConfirmSignOut(true)} type="button">
                  Sign out of every site
                </button>
              )}
            </div>
          ) : null}
          <p className="m-0 text-[12px] text-computer-faint" data-testid="computer-help">
            {COMPUTER_HELP}
          </p>
        </div>
      ) : null}
      {youHaveControl ? (
        <textarea
          aria-label="Type into the browser"
          className="sr-only"
          onInput={(event) => {
            live.typeText(event.currentTarget.value);
            event.currentTarget.value = "";
          }}
          onKeyDown={(event) => {
            if (TEXT_KEYS.includes(event.key)) live.key("down")(event);
          }}
          onKeyUp={(event) => {
            if (TEXT_KEYS.includes(event.key)) live.key("up")(event);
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
        <div className="grid justify-items-center gap-2">
          <p>{state.status === "no-server" ? "Connect a server first." : state.status === "unpaired" ? "Connect this browser again first." : unshownBotLine(state, slug, "computer")}</p>
          {state.status === "unreadable" ? <RetryBotRead /> : null}
        </div>
      </section>
    );
  }
  return <Computer bot={state.bot} />;
}
