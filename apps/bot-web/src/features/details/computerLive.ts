/**
 * A Bot's browser, live: what the full Computer page (ComputerPage) and the panel's Computer tab
 * (ComputerTab) share. One stream per Bot (screenHub), the launcher's status, Take over and Give
 * back, the owner's own inputs, downloads, the sites it may use and Sign out, and the canvas's
 * pointer and keys mapped to the page (letterboxed, so a click lands where it was seen).
 */
import { useAtomValue } from "@effect/atom-react";
import type { ComputerOwnerInput } from "@open-bots/bot-kit/control";
import type { ComputerStreamClient, ComputerStreamControl, ComputerStreamInput } from "@open-bots/t3-adapter";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type WheelEvent } from "react";

import { t3 } from "../../connection/client";
import { launcherControlClient, useIsPhoneCredential } from "../../connection/control";
import { postComputerInput, useLauncherComputer } from "../../connection/launcherComputer";
import { notifyRulesChanged, useBotRules } from "../../lib/savedRules";
import { toast } from "../../lib/toast";
import { useComputerCanOperate } from "./canOperate";
import { pageCoords } from "./pageCoords";
import type { SaveAnswer } from "./ComputerDownloads";
import type { AllowedSite } from "./ComputerSites";
import { screenHub } from "./screen";
import type { DetailsBot } from "./useDetailsBot";

export interface StreamState {
  readonly connected: boolean;
  readonly viewport: { readonly width: number; readonly height: number } | null;
  readonly control: ComputerStreamControl | null;
  readonly painted: boolean;
}

const IDLE_STREAM: StreamState = { connected: false, viewport: null, control: null, painted: false };

/**
 * Streams the Bot's browser while it is open and the canvas is mounted: every frame (or `fps` a
 * second), through the one stream per Bot (./screen, screenHub.ts). The last frame this tab saw
 * paints at once, so a reopened view never starts blank.
 */
export function useLauncherStream(botId: string, open: boolean, canOperate: boolean, canvas: HTMLCanvasElement | null, fps?: number) {
  const [state, setState] = useState<StreamState>(IDLE_STREAM);
  const client = useRef<ComputerStreamClient | null>(null);
  useEffect(() => {
    setState(IDLE_STREAM);
    const control = launcherControlClient();
    if (!open || canvas === null || control === null) return;
    const painter = t3.computer.framePainter(canvas, () => setState((current) => (current.painted ? current : { ...current, painted: true })));
    const last = screenHub.lastFrame(botId);
    if (last !== null) painter.paint(last);
    // QA reads these (docs/dev/qa.md): frames painted from the stream, and whether it streams now.
    let frames = Number(canvas.dataset.frames ?? 0);
    canvas.dataset.streaming = "";
    const { stream, unsubscribe } = screenHub.subscribe(control, botId, canOperate, {
      ...(fps === undefined ? {} : { fps }),
      onFrame: (jpeg) => {
        painter.paint(jpeg);
        frames += 1;
        canvas.dataset.frames = String(frames);
      },
      onViewport: (viewport) => setState((current) => ({ ...current, viewport })),
      onControl: (next) => setState((current) => ({ ...current, control: next })),
      onConnectedChange: (connected) => setState((current) => ({ ...current, connected })),
    });
    client.current = stream;
    return () => {
      unsubscribe();
      painter.stop();
      delete canvas.dataset.streaming;
      client.current = null;
    };
  }, [botId, open, canOperate, canvas, fps]);
  return { state, client };
}

const modifiersOf = (event: { readonly altKey: boolean; readonly ctrlKey: boolean; readonly metaKey: boolean; readonly shiftKey: boolean }) =>
  (event.altKey ? 1 : 0) | (event.ctrlKey ? 2 : 0) | (event.metaKey ? 4 : 0) | (event.shiftKey ? 8 : 0);
const BUTTONS = ["left", "middle", "right"] as const;
/** The keys the hidden textarea (a phone's keyboard) passes on as keys rather than text. */
/**
 * Why a start failed, as the Computer tab says it: the launcher's sentence as it is when it already
 * names the browser ("The browser for Bots needs libraries…"), else after "The browser didn't start:".
 */
export function startFailedText(error: string): string {
  return /^The browser\b/.test(error) ? error : `The browser didn't start: ${error}`;
}

export const TEXT_KEYS = ["Enter", "Backspace", "Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Escape", "Delete"];

/**
 * A Bot's computer for one view: the launcher's status, the stream, and what the owner can do.
 * `fps` caps the frames this view paints (unset: every one).
 */
export function useComputerLive(bot: DetailsBot, options: { readonly fps?: number; readonly streaming?: boolean } = {}) {
  const computer = useLauncherComputer(bot.slug);
  const info = computer.status === "ready" || computer.status === "error" ? computer.info : null;
  const chat = useAtomValue(t3.thread.chatOutlineAtom(bot.environmentId, bot.homeThread?.id ?? null));
  const phone = useIsPhoneCredential();
  // A phone takes over with the `computer` scope (canOperate.ts); On/Off widens what a Bot can do,
  // so it stays on the computer.
  const canOperate = useComputerCanOperate();
  const open = info?.enabled === true && info.running;
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  const { state, client } = useLauncherStream(bot.slug, open && options.streaming !== false, canOperate, canvas, options.fps);
  const youHaveControl = (state.control?.controller ?? info?.controller) === "you";
  const [taking, setTaking] = useState(false);
  // Take over before the browser runs: the launcher starts it first, which takes a few seconds.
  const [starting, setStarting] = useState(false);
  /** Why the last start failed (the launcher's sentence), shown where it was pressed. */
  const [startError, setStartError] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  /** The install was pressed and the launcher hasn't answered yet. */
  const [installAsked, setInstallAsked] = useState(false);

  useEffect(() => {
    if (!taking) return;
    if (youHaveControl) return setTaking(false);
    // A refused take (the browser closed meanwhile) must not leave the button stuck.
    const timer = setTimeout(() => setTaking(false), 5_000);
    return () => clearTimeout(timer);
  }, [taking, youHaveControl]);

  const pending = [...(chat?.pending.approvals ?? []), ...(chat?.pending.questions ?? [])].toSorted((a, b) => a.createdAt.localeCompare(b.createdAt));
  const refresh = computer.refresh;

  /** Sends one input straight to the launcher (not the stream's queue): null, or why it was refused. */
  const post = useCallback(
    async (input: ComputerStreamInput | ComputerOwnerInput): Promise<string | null> => {
      const control = launcherControlClient();
      if (control === null) return "Connect this browser again first.";
      // Counted for the Bot's stream: a frame poll already out when this was answered can't undo it.
      const result = await postComputerInput(control, bot.slug, input);
      refresh();
      if (result.ok) return null;
      return result.code === "not_in_control" ? "Take over first." : result.error.replace(/^the computer didn't answer: /, "");
    },
    [bot.slug, refresh],
  );
  const takeOver = async () => {
    // The browser is open and streaming: the stream's queue keeps the order with what you send next.
    if (open && client.current?.send({ type: "takeControl" })) return setTaking(true);
    setStarting(true);
    setStartError(null);
    const refusal = await post({ type: "takeControl" });
    setStarting(false);
    if (refusal === null) setTaking(true);
    else {
      setStartError(refusal);
      toast({ type: "error", title: "Couldn't take over", description: refusal });
    }
  };
  const giveBack = () => {
    if (!client.current?.send({ type: "releaseControl" })) void post({ type: "releaseControl" });
  };
  const ownerInput = async (input: ComputerOwnerInput, failure: string) => {
    const refusal = await post(input);
    if (refusal !== null) toast({ type: "error", title: failure, description: refusal });
    return refusal;
  };
  const tabInput = (input: ComputerOwnerInput) => ownerInput(input, input.type === "closeTab" ? "Couldn't close the tab" : "Couldn't show that tab");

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
    if (control === null) return { ok: false, error: "Connect this browser again first." };
    const result = await control.computer.saveDownload(bot.slug, id);
    return result.ok ? { ok: true, saved: result.value.saved } : { ok: false, error: result.error };
  };
  const deleteDownload = async (id: string): Promise<string | null> => {
    const control = launcherControlClient();
    if (control === null) return "Connect this browser again first.";
    const result = await control.computer.deleteDownload(bot.slug, id);
    refresh();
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
  /** "Install the browser": starts it on the launcher (or joins the one running); its progress comes with the status. */
  const installBrowser = async () => {
    const control = launcherControlClient();
    if (control === null) return;
    setInstallAsked(true);
    const result = await control.computer.installBrowser();
    setInstallAsked(false);
    refresh();
    if (!result.ok) toast({ type: "error", title: "Couldn't install the browser", description: result.error });
  };
  /** Sign out of every site; true once it is done. */
  const signOut = async (forgetSites: boolean): Promise<boolean> => {
    const control = launcherControlClient();
    if (control === null) return false;
    setSigningOut(true);
    const result = await control.computer.signOut(bot.slug, { forgetSites });
    setSigningOut(false);
    if (forgetSites) notifyRulesChanged(bot.slug);
    if (result.ok) {
      refresh();
      toast({ type: "success", title: forgetSites ? `${bot.name} is signed out of every site and asks again before opening one` : `${bot.name} is signed out of every site` });
    } else toast({ type: "error", title: "Couldn't sign out", description: result.error });
    return result.ok;
  };

  // The canvas: pointer, wheel and keys reach the page only while you hold it.
  const toPage = (event: { readonly clientX: number; readonly clientY: number }) => {
    if (!canvas) return null;
    const page = state.viewport ?? { width: canvas.width, height: canvas.height };
    return pageCoords(canvas.getBoundingClientRect(), page, event);
  };
  const pointer = (action: "move" | "down" | "up") => (event: PointerEvent<HTMLCanvasElement>) => {
    if (!youHaveControl) return;
    if (action === "down") event.currentTarget.focus();
    const at = toPage(event);
    if (at === null) return;
    client.current?.send({ type: "mouse", action, x: at.x, y: at.y, button: action === "move" ? "none" : (BUTTONS[event.button] ?? "left"), buttons: event.buttons, clickCount: Math.min(3, Math.max(1, event.detail)), modifiers: modifiersOf(event) });
  };
  const wheel = (event: WheelEvent<HTMLCanvasElement>) => {
    if (!youHaveControl) return;
    const at = toPage(event);
    if (at === null) return;
    client.current?.send({ type: "wheel", x: at.x, y: at.y, deltaX: event.deltaX, deltaY: event.deltaY, modifiers: modifiersOf(event) });
  };
  const key = (action: "down" | "up") => (event: KeyboardEvent<HTMLElement>) => {
    if (!youHaveControl) return;
    event.preventDefault();
    // The page's keys are the page's: Escape here never closes the panel or the Computer page.
    event.stopPropagation();
    const printable = event.key.length === 1 && !event.ctrlKey && !event.metaKey;
    client.current?.send({ type: "key", action, key: event.key, code: event.code, keyCode: event.keyCode, ...(printable && action === "down" ? { text: event.key } : {}), modifiers: modifiersOf(event) });
  };
  const typeText = (text: string) => {
    if (text) client.current?.send({ type: "text", text });
  };
  const canvasProps = {
    onContextMenu: (event: { preventDefault: () => void }) => youHaveControl && event.preventDefault(),
    onKeyDown: key("down"),
    onKeyUp: key("up"),
    onPointerDown: pointer("down"),
    onPointerMove: pointer("move"),
    onPointerUp: pointer("up"),
    onWheel: wheel,
    ref: setCanvas,
    tabIndex: 0,
  };

  return {
    computer,
    info,
    chat,
    phone,
    canOperate,
    open,
    stream: state,
    client,
    youHaveControl,
    taking,
    starting,
    startError,
    switching,
    signingOut,
    pending,
    waiting: pending.length > 0,
    sites,
    rules,
    post,
    takeOver,
    giveBack,
    ownerInput,
    tabInput,
    saveDownload,
    deleteDownload,
    setEnabled,
    installBrowser,
    installAsked,
    signOut,
    key,
    typeText,
    canvasProps,
  };
}

export type ComputerLive = ReturnType<typeof useComputerLive>;
