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
import { useAtomValue } from "@effect/atom-react";
import { formatClock, siteOf } from "@open-bots/bot-kit/chat";
import { relativeAt } from "@open-bots/bot-kit/routines";
import type { ComputerInfo, ComputerOwnerInput } from "@open-bots/bot-kit/control";
import { BotAvatar } from "@open-bots/bot-ui/avatar/BotAvatar";
import { Switch } from "@open-bots/bot-ui/components/switch";
import { cn } from "@open-bots/bot-ui/lib/utils";
import type { ComputerStreamClient, ComputerStreamControl, ComputerStreamInput } from "@open-bots/t3-adapter";
import { useNavigate, useParams } from "@tanstack/react-router";
import { HandIcon, KeyboardIcon, XIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type WheelEvent } from "react";

import { t3 } from "../../connection/client";
import { launcherControlClient, useIsPhoneCredential } from "../../connection/control";
import { connectLauncherStream, useLauncherComputer } from "../../connection/launcherComputer";
import { useDeviceSelf } from "../../lib/devices";
import { notifyRulesChanged, useBotRules } from "../../lib/savedRules";
import { toast } from "../../lib/toast";
import { ComputerAddress } from "./ComputerAddress";
import { ComputerDownloads, type SaveAnswer } from "./ComputerDownloads";
import { ComputerSites, SignOutConfirm, type AllowedSite } from "./ComputerSites";
import { ComputerTabs } from "./ComputerTabs";
import { useJumpToCard } from "./RoutinesSection";
import { useDetailsBot, type DetailsBot } from "./useDetailsBot";
import { browserZone, useMinuteNow } from "./ui";

/** The help line (docs/hld/computer-use.md "What the owner gets"), word for word. */
export const COMPUTER_HELP = "Runs on this computer, apart from your own browser and your other Bots.";

const modifiersOf = (event: { readonly altKey: boolean; readonly ctrlKey: boolean; readonly metaKey: boolean; readonly shiftKey: boolean }) =>
  (event.altKey ? 1 : 0) | (event.ctrlKey ? 2 : 0) | (event.metaKey ? 4 : 0) | (event.shiftKey ? 8 : 0);
const BUTTONS = ["left", "middle", "right"] as const;
const TEXT_KEYS = ["Enter", "Backspace", "Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Escape", "Delete"];

interface StreamState {
  readonly connected: boolean;
  readonly viewport: { readonly width: number; readonly height: number } | null;
  readonly control: ComputerStreamControl | null;
  readonly painted: boolean;
}

const IDLE_STREAM: StreamState = { connected: false, viewport: null, control: null, painted: false };

/** Streams the Bot's browser from the launcher while it is open and the canvas is mounted. */
function useLauncherStream(botId: string, open: boolean, canOperate: boolean, canvas: HTMLCanvasElement | null) {
  const [state, setState] = useState<StreamState>(IDLE_STREAM);
  const client = useRef<ComputerStreamClient | null>(null);
  useEffect(() => {
    setState(IDLE_STREAM);
    const control = launcherControlClient();
    if (!open || canvas === null || control === null) return;
    const painter = t3.computer.framePainter(canvas, () => setState((current) => (current.painted ? current : { ...current, painted: true })));
    const stream = connectLauncherStream(
      control,
      botId,
      {
        onFrame: (jpeg) => painter.paint(jpeg),
        onViewport: (viewport) => setState((current) => ({ ...current, viewport })),
        onControl: (next) => setState((current) => ({ ...current, control: next })),
        onConnectedChange: (connected) => setState((current) => ({ ...current, connected })),
        onUnauthorized: () => undefined,
      },
      { canOperate },
    );
    client.current = stream;
    return () => {
      stream.stop();
      painter.stop();
      client.current = null;
    };
  }, [botId, open, canOperate, canvas]);
  return { state, client };
}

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
  const threadId = bot.homeThread?.id ?? null;
  const computer = useLauncherComputer(bot.slug, { fast: true });
  const info = computer.status === "ready" || computer.status === "error" ? computer.info : null;
  const chat = useAtomValue(t3.thread.chatOutlineAtom(bot.environmentId, threadId));
  const phone = useIsPhoneCredential();
  const self = useDeviceSelf();
  // A phone takes over with the `computer` scope (one paired before it came has to pair again);
  // On/Off widens what a Bot can do, so it stays on the computer.
  const canOperate = !phone || (self?.status === "ok" && self.value.scopes.includes("computer"));
  const open = info?.enabled === true && info.running;
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  const { state, client } = useLauncherStream(bot.slug, open, canOperate, canvas);
  const keyboard = useRef<HTMLTextAreaElement>(null);
  const jump = useJumpToCard(bot);
  const close = useCallback(() => void navigate({ to: "/bots/$slug", params: { slug: bot.slug } }), [navigate, bot.slug]);
  const youHaveControl = (state.control?.controller ?? info?.controller) === "you";
  const [taking, setTaking] = useState(false);
  // Take over before the browser runs: the launcher starts it first, which takes a few seconds.
  const [starting, setStarting] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    if (!taking) return;
    if (youHaveControl) return setTaking(false);
    // A refused take (the browser closed meanwhile) must not leave the button stuck.
    const timer = setTimeout(() => setTaking(false), 5_000);
    return () => clearTimeout(timer);
  }, [taking, youHaveControl]);

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && !youHaveControl) close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close, youHaveControl]);

  const pending = [...(chat?.pending.approvals ?? []), ...(chat?.pending.questions ?? [])].toSorted((a, b) => a.createdAt.localeCompare(b.createdAt));
  const waiting = pending.length > 0;
  const loading = computer.status === "loading";
  const chip = chipOf(info, state, youHaveControl, waiting, loading, chat?.activity.working === true);
  const site = info?.site ?? siteOf(info?.url ?? null);
  const steps = (info?.steps ?? [])
    .filter((step) => step.text !== null)
    .slice(-6)
    .map((step, index) => ({ key: `${String(step.ts)}:${index}`, time: formatClock(isoOf(step.ts), undefined, browserZone()), text: step.text!, refused: step.decision === "refused" || step.decision === "denied" }));

  /** Sends one input straight to the launcher (not the stream's queue): null, or why it was refused. */
  const post = async (input: ComputerStreamInput | ComputerOwnerInput): Promise<string | null> => {
    const control = launcherControlClient();
    if (control === null) return "Pair with this computer's launcher first.";
    const result = await control.computer.input(bot.slug, input);
    computer.refresh();
    if (result.ok) return null;
    return result.code === "not_in_control" ? "Take over first." : result.error;
  };
  const takeOver = async () => {
    // The browser is open and streaming: the stream's queue keeps the order with what you send next.
    if (open && client.current?.send({ type: "takeControl" })) return setTaking(true);
    setStarting(true);
    const refusal = await post({ type: "takeControl" });
    setStarting(false);
    if (refusal === null) setTaking(true);
    else toast({ type: "error", title: "Couldn't take over", description: refusal });
  };
  const giveBack = () => {
    if (!client.current?.send({ type: "releaseControl" })) void post({ type: "releaseControl" });
  };
  const tabInput = async (input: ComputerOwnerInput) => {
    const refusal = await post(input);
    if (refusal !== null) toast({ type: "error", title: input.type === "closeTab" ? "Couldn't close the tab" : "Couldn't show that tab", description: refusal });
  };
  const rules = useBotRules(bot.slug);
  // A rule made elsewhere (a chat card in another tab or on the phone; this tab hears its own through
  // notifyRulesChanged): its Allow once runs the open, so the steps change, and the list is read again.
  const stepsKey = `${String(info?.lastStepAt ?? "")}|${info?.steps.length ?? 0}|${String(info?.steps.at(-1)?.ts ?? "")}`;
  const lastStepsKey = useRef(stepsKey);
  const refreshRules = rules.refresh;
  useEffect(() => {
    if (lastStepsKey.current === stepsKey) return;
    lastStepsKey.current = stepsKey;
    refreshRules();
  }, [stepsKey, refreshRules]);
  const sites = useMemo<ReadonlyArray<AllowedSite>>(
    () => (rules.view?.rules ?? []).flatMap((rule) => (rule.kind === "browser-site" && typeof rule.match.site === "string" ? [{ ruleId: rule.id, site: rule.match.site }] : [])),
    [rules.view],
  );
  const saveDownload = async (id: string): Promise<SaveAnswer> => {
    const control = launcherControlClient();
    if (control === null) return { ok: false, error: "Pair with this computer's launcher first." };
    const result = await control.computer.saveDownload(bot.slug, id);
    return result.ok ? { ok: true, saved: result.value.saved } : { ok: false, error: result.error };
  };
  const deleteDownload = async (id: string): Promise<string | null> => {
    const control = launcherControlClient();
    if (control === null) return "Pair with this computer's launcher first.";
    const result = await control.computer.deleteDownload(bot.slug, id);
    computer.refresh();
    return result.ok ? null : result.error;
  };

  const setEnabled = async (enabled: boolean) => {
    const control = launcherControlClient();
    if (control === null) return;
    setSwitching(true);
    const result = await control.computer.setEnabled(bot.slug, enabled);
    setSwitching(false);
    if (result.ok) computer.apply(result.value);
    else toast({ type: "error", title: enabled ? "Couldn't turn the computer on" : "Couldn't turn the computer off", description: result.error });
  };
  const signOut = async (forgetSites: boolean) => {
    const control = launcherControlClient();
    if (control === null) return;
    setSigningOut(true);
    const result = await control.computer.signOut(bot.slug, { forgetSites });
    setSigningOut(false);
    setConfirmSignOut(false);
    if (forgetSites) notifyRulesChanged(bot.slug);
    if (result.ok) {
      computer.refresh();
      toast({ type: "success", title: forgetSites ? `${bot.name} is signed out of every site and asks again before opening one` : `${bot.name} is signed out of every site` });
    } else toast({ type: "error", title: "Couldn't sign out", description: result.error });
  };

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
    client.current?.send({ type: "mouse", action, x, y, button: action === "move" ? "none" : (BUTTONS[event.button] ?? "left"), buttons: event.buttons, clickCount: Math.min(3, Math.max(1, event.detail)), modifiers: modifiersOf(event) });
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
        {open ? <ComputerTabs canOperate={canOperate} holding={youHaveControl} onClose={(tabId) => void tabInput({ type: "closeTab", tabId })} onView={(tabId) => void tabInput({ type: "viewTab", tabId })} tabs={info?.tabs ?? []} /> : null}
        {open && youHaveControl && canOperate ? (
          <div className="w-full max-w-[1100px] px-4 pb-2 md:px-0">
            <ComputerAddress onOpen={(url) => post({ type: "navigate", url })} url={info?.tabs.find((tab) => tab.viewing)?.url ?? info?.url ?? null} />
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
            <button className="inline-flex h-11 items-center gap-2 rounded-full bg-computer-fg px-5 text-[15px] font-semibold text-computer-bg" data-testid="computer-release" onClick={giveBack} type="button">
              Give back
            </button>
          ) : info?.enabled && (!open || state.connected) ? (
            // Whenever the computer is on, also before the browser runs: taking over starts it.
            <button
              className="inline-flex h-11 items-center gap-2 rounded-full bg-computer-fg px-5 text-[15px] font-semibold text-computer-bg disabled:opacity-50"
              data-state={starting ? "starting" : taking ? "taking" : "idle"}
              data-testid="computer-take"
              disabled={taking || starting || !canOperate}
              onClick={() => void takeOver()}
              title={canOperate ? undefined : "Pair this phone again to take over."}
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
              onCheckedChange={(checked) => void setEnabled(checked)}
            />
          </label>
          {phone ? <p className="m-0 -mt-2 text-[12px] text-computer-faint">Turn it on or off on your computer.</p> : null}
          <ComputerDownloads canOperate={canOperate} downloads={info.downloads} onDelete={deleteDownload} onSave={saveDownload} />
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
            const text = event.currentTarget.value;
            if (text) client.current?.send({ type: "text", text });
            event.currentTarget.value = "";
          }}
          onKeyDown={(event) => {
            if (TEXT_KEYS.includes(event.key)) key("down")(event);
          }}
          onKeyUp={(event) => {
            if (TEXT_KEYS.includes(event.key)) key("up")(event);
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
