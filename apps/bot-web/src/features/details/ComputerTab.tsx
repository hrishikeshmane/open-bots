/**
 * The Bot panel's Computer tab (docs/design/shell/README.md §4.1): the Bot's own browser, live,
 * inside its panel. Exported for the panel (unit S3 mounts it as `ComputerTab`, a
 * `ComponentType<DetailsSectionProps>`); until then the panel's Activity shows it where the
 * Computer thumbnail was.
 *
 *   loading      one muted line
 *   unavailable  why, in one sentence, and the next step (Try again where reading again can help)
 *   off          computer use is off for this Bot: Turn on (on a phone: turn it on from your computer)
 *   unready      a part a browser needs is missing here: the launcher's sentence, Open a browser disabled
 *   install      the browser isn't installed here: Install the browser (a one-time download, its size),
 *                then its progress bar, then idle; a failure says why with Try again (never on a phone)
 *   idle         "Open a browser": it starts the browser and hands it to you (today's Take over first),
 *                the pill growing into the frame
 *   live         who is in control with Take over / Give back, then the page in a card: back, forward,
 *                reload and the address (typed while you hold it), the page itself, live; Full screen
 *                opens the Computer page; Close closes the browser (asking first while the Bot is busy)
 *
 * Under it, a tap away: its tabs, the sites it may use, the sites it is signed in to (and Sign out of
 * every site), its downloads (Save to the Bot's folder). Last, a muted card on keeping it working.
 * The page view is the page's own pixels on the always-dark computer colour; the rest takes the theme.
 */
import type { ComputerBrowserInstall } from "@open-bots/bot-kit/control";
import { downloadLine } from "@open-bots/bot-kit/readiness";
import { lastInputWasPointer } from "@open-bots/bot-ui/lib/inputModality";
import { prefersReducedMotion } from "@open-bots/bot-ui/lib/reducedMotion";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useNavigate } from "@tanstack/react-router";
import { ArrowLeftIcon, ArrowRightIcon, ChevronRightIcon, DownloadIcon, GlobeIcon, HandIcon, KeyboardIcon, Maximize2Icon, PowerIcon, RotateCwIcon, XIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";

import type { DetailsSectionProps } from "../../app/registry/types";
import { useShell } from "../../app/shell/ShellContext";
import { launcherCli } from "../../connection/launcherCli";
import { readCssDuration } from "../../lib/cssTime";
import { CodeText } from "../connection/ui";
import { AddressMark, ComputerAddress, shownAddress } from "./ComputerAddress";
import { ComputerDownloads } from "./ComputerDownloads";
import { startFailedText, TEXT_KEYS, useComputerLive, type ComputerLive } from "./computerLive";
import { PANEL_PILL } from "./computerPill";
import { ComputerSites, SignOutConfirm } from "./ComputerSites";
import { computerTabState, type ComputerTabState } from "./computerStatus";
import { ComputerTabs } from "./ComputerTabs";
import { useJumpToCard } from "./RoutinesSection";
import { useSeen } from "./ScreenPreview";
import type { DetailsBot } from "./useDetailsBot";
import { useSelectedBot } from "./useSelectedBot";

/** A 30px round control in the browser's bar (44px on a phone). */
const ROUND =
  "press grid size-[30px] shrink-0 place-items-center rounded-full text-muted-foreground outline-none transition-colors duration-(--duration-color) hover:bg-pill hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:text-faint disabled:opacity-60 touch:size-11 [&_svg]:size-4";
/** The status line's round controls: 28px (44px on a phone), so the words keep their room in a narrow panel. */
const ROUND_SMALL = cn(ROUND, "size-7");
/** The group label above a group (shell design §0: 12px medium muted, above the group). */
const GROUP_LABEL = "m-0 mx-1 mb-2 text-12 leading-4 font-medium text-faint";
/** A sentence under a control: 13px muted. */
const NOTE = "m-0 mx-1 text-13 leading-4.75 text-muted-foreground text-pretty";

export function ComputerTab(props: DetailsSectionProps) {
  const state = useSelectedBot(props.selection);
  // Full screen (the Computer page) covers the panel: one live view at a time.
  const fullScreen = useShell().pathname.endsWith("/computer");
  if (state.status !== "ready" || fullScreen) return null;
  return <BotComputer bot={state.bot} key={state.bot.slug} />;
}

function BotComputer(props: { readonly bot: DetailsBot }) {
  const { bot } = props;
  const [root, setRoot] = useState<HTMLElement | null>(null);
  // Frames only while the tab is on screen and the page is visible (the stream stops with its last viewer).
  const seen = useSeen(root);
  const live = useComputerLive(bot, { streaming: seen });
  const state = computerTabState(live.computer, { botName: bot.name, phone: live.phone, pairCommand: launcherCli().pairCommand });
  // Where "Open a browser" was when it was pressed: the frame grows from there.
  const growFrom = useRef<DOMRect | null>(null);
  const [focusAddress, setFocusAddress] = useState(false);
  const start = (from: HTMLElement) => {
    growFrom.current = lastInputWasPointer() ? from.getBoundingClientRect() : null;
    setFocusAddress(true);
    void live.takeOver();
  };
  return (
    <section aria-label={`${bot.name}'s computer`} className="grid min-w-0 grid-cols-[minmax(0,1fr)]" data-state={state.kind} data-testid="computer-tab-view" ref={setRoot}>
      <Head bot={bot} live={live} onStart={start} state={state} />
      {state.kind === "live" ? <LiveView bot={bot} focusAddress={focusAddress} growFrom={growFrom} live={live} onAddressFocused={() => setFocusAddress(false)} /> : null}
      {live.info?.enabled ? <ItsBrowser bot={bot} live={live} /> : null}
      {state.kind === "unavailable" ? null : <KeepCard bot={bot} />}
    </section>
  );
}

/** Every state but live: its sentence and its one control. */
function Head(props: { readonly bot: DetailsBot; readonly live: ComputerLive; readonly state: ComputerTabState; readonly onStart: (from: HTMLElement) => void }) {
  const { bot, live, state } = props;
  switch (state.kind) {
    case "live":
      return null;
    case "loading":
      return (
        <p className={NOTE} data-testid="computer-tab-loading">
          Checking…
        </p>
      );
    case "unavailable":
      return (
        <div className="grid justify-items-start gap-3" data-testid="computer-unavailable">
          <p className={NOTE}>
            <CodeText text={state.text} />
          </p>
          {state.retry ? (
            <button className={PANEL_PILL} data-testid="computer-retry" onClick={() => live.computer.refresh()} type="button">
              Try again
            </button>
          ) : null}
        </div>
      );
    case "off":
      return (
        <div className="grid justify-items-start gap-3" data-testid="computer-off">
          {state.canTurnOn ? (
            <StartPill busy={live.switching} data-testid="computer-turn-on" icon={<PowerIcon />} label={live.switching ? "Turning on…" : "Turn on"} onClick={() => void live.setEnabled(true)} />
          ) : null}
          <p className={NOTE}>
            <CodeText text={state.text} />
          </p>
        </div>
      );
    case "install":
      return <InstallBrowser install={state.install} live={live} />;
    case "unready":
    case "idle": {
      const blocked = state.kind === "unready" || !live.canOperate;
      const why =
        state.kind === "unready"
          ? state.text
          : !live.canOperate
            ? "This phone can watch but not take over. Pair it again from your computer to take over."
            : live.startError !== null
              ? startFailedText(live.startError)
              : `Watch what ${bot.name} does on the web, and take over when it asks.`;
      return (
        <div className="grid justify-items-start gap-3" data-testid="computer-idle">
          <StartPill
            busy={live.starting}
            data-state={live.starting ? "starting" : "idle"}
            data-testid="computer-start"
            disabled={blocked}
            icon={<GlobeIcon />}
            label={live.starting ? "Opening…" : "Open a browser"}
            onClick={(event) => props.onStart(event.currentTarget)}
          />
          <p className={NOTE} data-testid="computer-idle-note" role={state.kind === "unready" || live.startError !== null ? "status" : undefined}>
            <CodeText text={why} />
          </p>
        </div>
      );
    }
  }
}

/**
 * The browser isn't installed: one button installs it (the launcher downloads the pinned build and
 * checks it), the bar follows the bytes, and the tab turns idle by itself once it is in place.
 */
function InstallBrowser(props: { readonly install: ComputerBrowserInstall; readonly live: ComputerLive }) {
  const { install, live } = props;
  const failed = install.phase === "failed" && !live.installAsked;
  const working = !failed && (live.installAsked || install.phase !== "idle");
  const downloading = working && install.phase === "downloading" && !live.installAsked;
  const fraction = downloading && install.totalBytes ? Math.min(1, install.receivedBytes / install.totalBytes) : 0;
  const size = install.totalBytes === null ? null : `${Math.round(install.totalBytes / 1_000_000)} MB`;
  return (
    <div className="grid justify-items-start gap-3" data-phase={failed ? "failed" : working ? install.phase : "idle"} data-testid="computer-install">
      {working ? null : (
        <StartPill busy={false} data-testid="computer-install-browser" icon={failed ? <RotateCwIcon /> : <DownloadIcon />} label={failed ? "Try again" : "Install the browser"} onClick={() => void live.installBrowser()} />
      )}
      {downloading ? (
        <div className="grid w-full gap-2" data-testid="computer-install-progress">
          <div aria-label="Installing the browser" aria-valuemax={100} aria-valuemin={0} aria-valuenow={Math.round(fraction * 100)} className="h-1.5 w-full overflow-hidden rounded-full bg-control" role="progressbar">
            {/* Constant motion: linear, and short, so it follows the bytes. */}
            <div className="h-full origin-left rounded-full bg-strong transition-transform duration-(--duration-color) ease-linear motion-reduce:transition-none" style={{ transform: `scaleX(${fraction})` }} />
          </div>
          <p className="m-0 mx-1 flex justify-between gap-3 text-13 leading-4.75 text-muted-foreground tabular-nums">
            <span>Installing the browser…</span>
            <span>{downloadLine(install.receivedBytes, install.totalBytes)}</span>
          </p>
        </div>
      ) : (
        <p className={NOTE} data-testid="computer-install-note" role={working || failed ? "status" : undefined}>
          {failed
            ? [install.failure?.message ?? "The browser couldn't be installed.", install.failure?.next].filter(Boolean).join(" ")
            : working
              ? live.installAsked && install.phase !== "unpacking" && install.phase !== "ready"
                ? "Starting the download…"
                : "Getting the browser ready…"
              : `Bots need their own browser on this computer. It's a one-time download${size === null ? "" : ` of ${size}`}.`}
        </p>
      )}
    </div>
  );
}

/** The 40px start pill with its mark (shell design §4.1). */
function StartPill(props: { readonly icon: ReactNode; readonly label: string; readonly busy: boolean; readonly disabled?: boolean; readonly onClick: (event: MouseEvent<HTMLButtonElement>) => void; readonly "data-testid": string; readonly "data-state"?: string }) {
  return (
    <button
      className="press inline-flex h-10 items-center gap-2 rounded-full bg-control ps-3 pe-4 text-14 font-medium text-foreground outline-none transition-colors duration-(--duration-color) hover:bg-pill-hover focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 touch:h-11 [&_svg]:size-4 [&_svg]:text-muted-foreground"
      data-state={props["data-state"]}
      data-testid={props["data-testid"]}
      disabled={props.disabled === true || props.busy}
      onClick={props.onClick}
      type="button"
    >
      {props.icon}
      {props.label}
    </button>
  );
}

/** Who has the browser, in a word or two (the address bar says where): the dot, the words, their tone. */
function statusOf(live: ComputerLive): { readonly text: string; readonly tone: "live" | "you" | "needs" | "idle" } {
  if (live.youHaveControl) return { text: "You have control", tone: "you" };
  if (live.waiting) return { text: "Paused · needs you", tone: "needs" };
  if (!live.stream.connected) return { text: "Connecting…", tone: "idle" };
  if (live.chat?.activity.working) return { text: "Browsing", tone: "live" };
  return { text: "Open", tone: "idle" };
}

const DOT: Readonly<Record<"live" | "you" | "needs" | "idle", string>> = { live: "bg-success motion-safe:animate-status-pulse", you: "bg-warning", needs: "bg-warning", idle: "bg-faint" };

function LiveView(props: { readonly bot: DetailsBot; readonly live: ComputerLive; readonly growFrom: { current: DOMRect | null }; readonly focusAddress: boolean; readonly onAddressFocused: () => void }) {
  const { bot, live, growFrom } = props;
  const navigate = useNavigate();
  const jump = useJumpToCard(bot);
  const card = useRef<HTMLDivElement>(null);
  const keyboard = useRef<HTMLTextAreaElement>(null);
  const address = useRef<HTMLInputElement | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const status = statusOf(live);
  const holding = live.youHaveControl && live.canOperate;
  const url = live.info?.tabs.find((tab) => tab.viewing)?.url ?? live.info?.url ?? null;
  const busy = live.chat?.activity.working === true && !live.youHaveControl;

  // The pill grows into the frame (clip-path from where it was, --duration-enter, --ease-out); a fade
  // under reduced motion; nothing from the keyboard (growFrom is null then).
  useLayoutEffect(() => {
    const from = growFrom.current;
    growFrom.current = null;
    const element = card.current;
    if (from === null || element === null || typeof element.animate !== "function") return;
    const styles = getComputedStyle(document.documentElement);
    const duration = readCssDuration("--duration-enter", 200, styles);
    const easing = styles.getPropertyValue("--ease-out").trim() || "ease-out";
    if (prefersReducedMotion()) {
      element.animate([{ opacity: 0 }, { opacity: 1 }], { duration, easing });
      return;
    }
    const to = element.getBoundingClientRect();
    const inset = `inset(${Math.max(0, from.top - to.top)}px ${Math.max(0, to.right - from.right)}px ${Math.max(0, to.bottom - from.bottom)}px ${Math.max(0, from.left - to.left)}px round 20px)`;
    element.animate([{ clipPath: inset, opacity: 0.6 }, { clipPath: "inset(0px 0px 0px 0px round 20px)", opacity: 1 }], { duration, easing });
  }, [growFrom]);

  const { focusAddress, onAddressFocused } = props;
  useEffect(() => {
    if (!focusAddress || !holding || address.current === null) return;
    address.current.focus();
    onAddressFocused();
  }, [focusAddress, holding, onAddressFocused]);

  const closeBrowser = async () => {
    setConfirmClose(false);
    await live.ownerInput({ type: "closeBrowser" }, "Couldn't close the browser");
  };
  const onClose = () => (busy ? setConfirmClose(true) : void closeBrowser());
  const go = (input: { readonly type: "back" | "forward" | "reload" }, failure: string) => void live.ownerInput(input, failure);
  const offNav = holding ? undefined : live.canOperate ? "Take over to use these" : "This phone can watch but not take over";

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2.5" data-controller={live.youHaveControl ? "you" : "agent"} data-testid="computer-live">
      {/* The words on their own line, whole ("You have con…", "Paused · n…" beside the pills in
          the 1440 panel), the controls on the line under them; one layout in every state, so the
          button you pressed stays where it was. */}
      <div className="mx-1 grid gap-1 text-13 text-muted-foreground" data-testid="computer-bar">
        {confirmClose ? (
          <>
            <p className="m-0 text-pretty text-foreground" data-testid="computer-close-ask">
              Close it? {bot.name} is using it.
            </p>
            <div className="flex min-h-8 items-center justify-end gap-1 touch:min-h-11" data-testid="computer-actions">
              <button className={cn(PANEL_PILL, "bg-transparent")} onClick={() => setConfirmClose(false)} type="button">
                Keep open
              </button>
              <button className={PANEL_PILL} data-testid="computer-close-confirm" onClick={() => void closeBrowser()} type="button">
                Close
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="m-0 flex min-w-0 items-center gap-2">
              <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", DOT[status.tone])} />
              <span className={cn("min-w-0 text-pretty", status.tone === "needs" && "text-warning-foreground")} data-testid="computer-status">
                {status.text}
              </span>
            </p>
            <div className="flex min-h-8 items-center gap-1 touch:min-h-11" data-testid="computer-actions">
              {live.youHaveControl ? (
                <>
                  <button aria-label="Keyboard" className={cn(ROUND_SMALL, "md:hidden")} onClick={() => keyboard.current?.focus()} type="button">
                    <KeyboardIcon />
                  </button>
                  <button className={cn(PANEL_PILL, "h-7 bg-foreground px-2.5 text-12.5 font-medium text-background hover:bg-foreground/90")} data-testid="computer-release" onClick={live.giveBack} type="button">
                    Give back
                  </button>
                </>
              ) : (
                <button
                  className={cn(PANEL_PILL, "h-7 px-2.5 text-12.5 font-medium")}
                  data-state={live.taking ? "taking" : "idle"}
                  data-testid="computer-take"
                  disabled={live.taking || !live.canOperate || !live.stream.connected}
                  onClick={() => void live.takeOver()}
                  title={live.canOperate ? undefined : "Pair this phone again from your computer to take over."}
                  type="button"
                >
                  <HandIcon aria-hidden="true" className="size-3.5" />
                  {live.taking ? "Taking over…" : "Take over"}
                </button>
              )}
              <button aria-label="Full screen" className={cn(ROUND_SMALL, "ms-auto")} data-testid="computer-expand" onClick={() => void navigate({ to: "/bots/$slug/computer", params: { slug: bot.slug } })} title="Full screen" type="button">
                <Maximize2Icon />
              </button>
              <button aria-label="Close the browser" className={ROUND_SMALL} data-testid="computer-close" disabled={!live.canOperate} onClick={onClose} title="Close the browser" type="button">
                <XIcon />
              </button>
            </div>
          </>
        )}
      </div>
      {live.youHaveControl ? (
        <p className={cn(NOTE, "-mt-1")} data-testid="computer-caption">
          {bot.name} waits until you give it back.
        </p>
      ) : live.waiting ? (
        <div className="mx-1 -mt-1 flex items-center gap-2">
          <p className={cn(NOTE, "mx-0 flex-1")} data-testid="computer-caption">
            {bot.name} is waiting on you in the chat.
          </p>
          <button className={PANEL_PILL} data-testid="computer-open-card" onClick={() => void jump(live.pending[0]!.requestId)} type="button">
            Open the card
          </button>
        </div>
      ) : null}
      <div className="rounded-card border border-group-border bg-group p-2" data-testid="computer-frame" ref={card}>
        <div className="flex min-h-[30px] items-center gap-1">
          <button aria-label="Back" className={ROUND} disabled={!holding} onClick={() => go({ type: "back" }, "Couldn't go back")} title={offNav ?? "Back"} type="button">
            <ArrowLeftIcon />
          </button>
          <button aria-label="Forward" className={ROUND} disabled={!holding} onClick={() => go({ type: "forward" }, "Couldn't go forward")} title={offNav ?? "Forward"} type="button">
            <ArrowRightIcon />
          </button>
          <button aria-label="Reload" className={ROUND} disabled={!holding} onClick={() => go({ type: "reload" }, "Couldn't reload")} title={offNav ?? "Reload"} type="button">
            <RotateCwIcon />
          </button>
          <span className="ms-1 min-w-0 flex-1">
            {holding ? (
              <ComputerAddress inputRef={address} onOpen={(next) => live.post({ type: "navigate", url: next })} tone="panel" url={url} />
            ) : (
              <span className="relative flex h-[30px] min-w-0 items-center rounded-full bg-control ps-7 pe-3 text-12.5 text-muted-foreground touch:h-11" data-testid="computer-url" title={url ?? undefined}>
                <AddressMark url={url} />
                <span className="truncate">{shownAddress(url) || "about:blank"}</span>
              </span>
            )}
          </span>
        </div>
        <div className={cn("relative mt-2 overflow-hidden rounded-[12px]", !live.stream.painted && "bg-computer-bg")} style={{ aspectRatio: live.stream.viewport ? `${live.stream.viewport.width} / ${live.stream.viewport.height}` : "16 / 10" }}>
          <canvas
            aria-label={live.info?.site ? `${bot.name}'s browser on ${live.info.site}` : `${bot.name}'s browser`}
            className={cn("block size-full object-contain outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset", !live.stream.painted && "opacity-0")}
            data-testid="computer-screen"
            title={holding ? undefined : offNav}
            {...live.canvasProps}
          />
          {!live.stream.painted ? <p className="absolute inset-0 m-0 grid place-items-center text-12.5 text-computer-muted">{live.starting || live.youHaveControl ? "Opening the browser…" : "Connecting to the browser…"}</p> : null}
        </div>
      </div>
      {live.youHaveControl ? (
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
    </div>
  );
}

type Piece = "tabs" | "sites" | "signed-in" | "downloads";

/** "Its browser": a row per piece it has, each opening in place (shell design §4.1). */
function ItsBrowser(props: { readonly bot: DetailsBot; readonly live: ComputerLive }) {
  const { bot, live } = props;
  const info = live.info!;
  const [openPiece, setOpenPiece] = useState<Piece | null>(null);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const rows: Array<{ readonly id: Piece; readonly label: string; readonly count: number; readonly body: ReactNode }> = [];
  if (live.open && info.tabs.length > 1) {
    rows.push({
      id: "tabs",
      label: "Tabs",
      count: info.tabs.length,
      body: <ComputerTabs canOperate={live.canOperate} holding={live.youHaveControl} onClose={(tabId) => void live.tabInput({ type: "closeTab", tabId })} onView={(tabId) => void live.tabInput({ type: "viewTab", tabId })} tabs={info.tabs} tone="panel" />,
    });
  }
  if (live.sites.length > 0) rows.push({ id: "sites", label: "Sites it may use", count: live.sites.length, body: <ComputerSites onRemove={live.rules.revoke} sites={live.sites} tone="panel" /> });
  if (info.signedIn.length > 0) {
    rows.push({
      id: "signed-in",
      label: "Sites it signed in to",
      count: info.signedIn.length,
      body: (
        <div className="grid gap-2 text-13" data-testid="computer-signed-in">
          <ul className="m-0 grid list-none gap-1 p-0 text-muted-foreground">
            {info.signedIn.map((site) => (
              <li className="truncate" key={site} title={site}>
                {site}
              </li>
            ))}
          </ul>
          {confirmSignOut ? (
            <SignOutConfirm
              botName={bot.name}
              busy={live.signingOut}
              onCancel={() => setConfirmSignOut(false)}
              onConfirm={(forget) => void live.signOut(forget).then(() => setConfirmSignOut(false))}
              sites={live.sites.length}
              tone="panel"
            />
          ) : (
            <button className={cn(PANEL_PILL, "justify-self-start")} data-testid="computer-sign-out" disabled={!live.canOperate} onClick={() => setConfirmSignOut(true)} type="button">
              Sign out of every site
            </button>
          )}
        </div>
      ),
    });
  }
  if (info.downloads.length > 0) {
    rows.push({ id: "downloads", label: "Downloads", count: info.downloads.length, body: <ComputerDownloads canOperate={live.canOperate} downloads={info.downloads} onDelete={live.deleteDownload} onSave={live.saveDownload} tone="panel" /> });
  }
  if (rows.length === 0) return null;
  return (
    <section aria-label="Its browser" className="mt-[22px]" data-testid="computer-its-browser">
      <h3 className={GROUP_LABEL}>Its browser</h3>
      <div className="rounded-group border border-group-border bg-group p-1">
        {rows.map((row) => {
          const expanded = openPiece === row.id;
          return (
            <div data-piece={row.id} key={row.id}>
              <button
                aria-expanded={expanded}
                className="press flex min-h-10 w-full items-center gap-3 rounded-row px-3 text-start text-14 text-foreground outline-none transition-colors duration-(--duration-color) hover:bg-pill focus-visible:ring-2 focus-visible:ring-ring touch:min-h-11"
                data-testid={`computer-row-${row.id}`}
                onClick={() => setOpenPiece(expanded ? null : row.id)}
                type="button"
              >
                <span className="min-w-0 flex-1 truncate">{row.label}</span>
                <span className="shrink-0 text-13 text-muted-foreground tabular-nums">{row.count}</span>
                <ChevronRightIcon aria-hidden="true" className={cn("size-3.5 shrink-0 text-faint transition-transform duration-(--duration-color) motion-reduce:transition-none", expanded && "rotate-90")} />
              </button>
              {expanded ? <div className="enter-fade px-3 pt-1 pb-3">{row.body}</div> : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** The last, muted card: where it keeps working (shell design §4.1; docs/guide/remote-access.md). No upsell. */
function KeepCard(props: { readonly bot: DetailsBot }) {
  return (
    <div className="mt-4 rounded-card border border-group-border bg-group p-4 text-13 leading-4.75 text-muted-foreground" data-testid="computer-keep">
      <b className="mb-1 block text-14 font-semibold text-foreground">It works while this computer is awake</b>
      Run OpenBots on a computer that stays on, and {props.bot.name} keeps going while your laptop sleeps. Your phone reaches it there.
    </div>
  );
}
