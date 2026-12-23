/**
 * Connecting an unpaired browser on this computer without a terminal (launcher
 * control/pairingRequests.mjs): the page asks this computer's launcher for a short code and shows
 * it; the owner types it where OpenBots is already signed in here (the OpenBots app, another
 * browser: BrowserRequests.tsx), and this page then collects a one-time /pair link and opens it.
 * Nothing is approved from this page, and the code alone grants nothing.
 *
 * Without a launcher to ask (a page served elsewhere, an older launcher, an origin it never
 * allowed) it shows the command, with Copy. Either way, a pairing finished in another tab of this
 * browser (`openbots open`) reloads this one into it.
 *
 * A request nobody shows is taken back (qa-fresh Q-07), so a browser is never asked to approve its
 * own code: when the screen goes away and none comes back within a moment (the browser was signed
 * in, often by a printed link, while it waited), when an ask comes back after its screen went,
 * and when this tab is signed in by a link (PairRoute) or in another tab. A reload keeps it (the
 * same code shows again). Taking it back needs the request's secret, which only this tab holds;
 * the launcher also drops a request whose page stopped asking after it.
 */
import { askToConnectBrowser, collectBrowserLink, withdrawBrowserRequest, type BrowserRequestAsk } from "@open-bots/bot-kit/control";
import { Button } from "@open-bots/bot-ui/components/button";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useCallback, useEffect, useRef, useState } from "react";

import { loopbackUrl, onLauncherControlSavedElsewhere } from "../../connection/control";
import { runtimeConfig } from "../../connection/runtimeConfig";
import { CommandLine, PHONE_TAP } from "./ui";

/** How often a waiting page asks whether its code was typed. */
const COLLECT_EVERY_MS = 1_500;
/** A request past its time, in the launcher's own words (pairingRequests.mjs), for when its answer can't be read. */
const RAN_OUT = "This code ran out. Ask for a new one.";
/** This tab's open request, so a reload keeps showing the same code instead of asking again. */
const SAVED_KEY = "openbots:browser-request:v1";

/** Where the page stands. */
export type BrowserAsk =
  | { readonly kind: "unavailable" }
  | { readonly kind: "asking" }
  | { readonly kind: "waiting"; readonly request: BrowserRequestAsk }
  | { readonly kind: "connecting" }
  | { readonly kind: "ended"; readonly text: string };

/** This computer's launcher, when this page is on loopback and the launcher said where it is. */
export function askingLauncher(): string | null {
  const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(window.location.hostname);
  return loopback ? loopbackUrl(runtimeConfig().controlUrl ?? null) : null;
}

function readSaved(launcher: string): BrowserRequestAsk | null {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(SAVED_KEY) ?? "null") as (BrowserRequestAsk & { readonly launcher?: string }) | null;
    if (saved === null || saved.launcher !== launcher || !(Date.parse(saved.expiresAt) > Date.now())) return null;
    return { id: saved.id, secret: saved.secret, code: saved.code, expiresAt: saved.expiresAt };
  } catch {
    return null;
  }
}

function save(launcher: string, request: BrowserRequestAsk | null): void {
  try {
    if (request === null) window.sessionStorage.removeItem(SAVED_KEY);
    else window.sessionStorage.setItem(SAVED_KEY, JSON.stringify({ ...request, launcher }));
  } catch {
    // a private window without storage asks again after a reload
  }
}

/** This tab's own waiting request, if it has one: the computer's prompt here never asks about it. */
export function ownRequestId(): string | null {
  const launcher = askingLauncher();
  return launcher === null ? null : (readSaved(launcher)?.id ?? null);
}

/** Screens showing a code, per launcher: while one is up, its request is still wanted. */
const showing = new Map<string, number>();
/** A screen that went away waits this long for another to take its request over (Home to New Bot, a window made narrow). */
const HANDOVER_MS = 1_000;
/** That wait, per launcher: one, counted from the last screen that went (an earlier one's end would cut the next hand-over short). */
const handingOver = new Map<string, number>();

/**
 * Takes this tab's own request back, unless a screen here still shows it: this browser was signed
 * in another way. Best effort; the launcher drops it soon by itself anyway.
 */
export async function withdrawOwnRequest(launcher: string | null = askingLauncher()): Promise<void> {
  if (launcher === null || (showing.get(launcher) ?? 0) > 0) return;
  const saved = readSaved(launcher);
  if (saved === null) return;
  save(launcher, null);
  await withdrawBrowserRequest(launcher, saved);
}

/** One ask at a time per launcher: a second mount (React's dev double effects, two notices) shares it instead of making another request. */
const inFlight = new Map<string, ReturnType<typeof askToConnectBrowser>>();
function askOnce(launcher: string): ReturnType<typeof askToConnectBrowser> {
  const running = inFlight.get(launcher);
  if (running !== undefined) return running;
  const asked = askToConnectBrowser(launcher).finally(() => inFlight.delete(launcher));
  inFlight.set(launcher, asked);
  return asked;
}

/** Opens the launcher's pairing link: only this app's own /pair page (never another address, or a `javascript:` one, from whatever answered on the launcher's port). */
const openLink = (link: string) => {
  let target: URL;
  try {
    target = new URL(link, window.location.href);
  } catch {
    return;
  }
  if (target.origin === window.location.origin && target.pathname === "/pair") window.location.replace(target.href);
};

/**
 * The ask and its wait: a code to show, then a link to open once the owner typed it on the
 * computer (`open`: the /pair page takes over; replaced in tests).
 */
export function useBrowserAsk(launcher: string | null, open: (link: string) => void = openLink): { readonly ask: BrowserAsk; readonly again: () => void } {
  const [ask, setAsk] = useState<BrowserAsk>(() => (launcher === null ? { kind: "unavailable" } : { kind: "asking" }));
  // The latest `open`, read when the link comes: the wait below must not restart on every render (the countdown renders each second).
  const opener = useRef(open);
  useEffect(() => {
    opener.current = open;
  });
  // Mounted: an ask that comes back after this screen went (the browser was signed in meanwhile) is taken back, not shown.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    if (launcher === null) return;
    showing.set(launcher, (showing.get(launcher) ?? 0) + 1);
    return () => {
      mounted.current = false;
      showing.set(launcher, (showing.get(launcher) ?? 1) - 1);
      // Gone for good (no screen took it over): nobody shows this code any more. A reload never gets here in time, so it keeps its code.
      window.clearTimeout(handingOver.get(launcher));
      handingOver.set(
        launcher,
        window.setTimeout(() => void withdrawOwnRequest(launcher), HANDOVER_MS),
      );
    };
  }, [launcher]);
  const start = useCallback(async () => {
    if (launcher === null) return setAsk({ kind: "unavailable" });
    const saved = readSaved(launcher);
    if (saved !== null) return setAsk({ kind: "waiting", request: saved });
    setAsk({ kind: "asking" });
    const result = await askOnce(launcher);
    if (result.ok) {
      if (!mounted.current) {
        // Another screen here shares this ask and shows it; else nobody will: take it back now.
        if ((showing.get(launcher) ?? 0) === 0) void withdrawBrowserRequest(launcher, result.value);
        return;
      }
      save(launcher, result.value);
      return setAsk({ kind: "waiting", request: result.value });
    }
    // Too many asking right now says so; anything else (no launcher, an older one, an origin it doesn't allow) leaves the command.
    setAsk(result.code === "too_many" || result.code === "rate_limited" ? { kind: "ended", text: result.error } : { kind: "unavailable" });
  }, [launcher]);
  useEffect(() => {
    void start();
  }, [start]);
  const request = ask.kind === "waiting" ? ask.request : null;
  useEffect(() => {
    if (launcher === null || request === null) return;
    let timer = 0;
    let stopped = false;
    const collect = async () => {
      window.clearTimeout(timer);
      const result = await collectBrowserLink(launcher, request);
      if (stopped) return;
      if (result.ok && result.value.state === "approved") {
        save(launcher, null);
        setAsk({ kind: "connecting" });
        // The /pair page swaps the link's one-time secrets and leaves them out of the address bar.
        opener.current(result.value.link);
        return;
      }
      // Only the launcher's own word (its `code`) ends the request. An answer that can't be read is none: a
      // reload cuts one off, and this page still runs a moment after it. Past its time nothing is worth asking after.
      if (!result.ok && (result.code !== undefined || (result.status !== 0 && Date.parse(request.expiresAt) <= Date.now()))) {
        save(launcher, null);
        return setAsk({ kind: "ended", text: result.code === undefined ? RAN_OUT : result.error });
      }
      timer = window.setTimeout(() => void collect(), COLLECT_EVERY_MS);
    };
    // At once: the computer is asked about a request only once its page shows the code and asks after it.
    void collect();
    // Back from typing the code elsewhere: ask at once.
    const now = () => {
      if (document.visibilityState === "visible") void collect();
    };
    document.addEventListener("visibilitychange", now);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", now);
    };
  }, [launcher, request]);
  // Signed in in another tab: this tab's request is moot (it shows the app after the reload).
  useEffect(() => onLauncherControlSavedElsewhere(() => void withdrawSavedThenReload()), []);
  return {
    ask,
    again: () => {
      if (launcher !== null) save(launcher, null);
      void start();
    },
  };
}

/** Before the reload into a pairing another tab finished: this tab's own request goes (no screen here will show it). */
async function withdrawSavedThenReload(): Promise<void> {
  const launcher = askingLauncher();
  const saved = launcher === null ? null : readSaved(launcher);
  if (launcher !== null && saved !== null) {
    save(launcher, null);
    await Promise.race([withdrawBrowserRequest(launcher, saved), new Promise((resolve) => window.setTimeout(resolve, 1_500))]);
  }
  window.location.reload();
}

function useCountdown(expiresAt: string | null): string | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (expiresAt === null) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [expiresAt]);
  if (expiresAt === null) return null;
  const left = Math.max(0, Date.parse(expiresAt) - now);
  return `${Math.floor(left / 60_000)}:${String(Math.floor((left % 60_000) / 1000)).padStart(2, "0")}`;
}

/**
 * "Connect this browser": the code and what to do with it, then the command for when nothing on
 * this computer is signed in yet. `command`: the launcher's pair command for this page's port.
 */
export function ConnectBrowser(props: { readonly command: string; readonly className?: string }) {
  const { ask, again } = useBrowserAsk(askingLauncher());
  const left = useCountdown(ask.kind === "waiting" ? ask.request.expiresAt : null);
  const commandOnly = ask.kind === "unavailable";
  return (
    <div className={cn("grid w-full max-w-sm justify-items-center gap-3 text-center", props.className)} data-state={ask.kind} data-testid="connect-browser">
      {ask.kind === "waiting" ? (
        <>
          <p className="text-13.5 text-muted-foreground max-md:text-15">Open OpenBots where it's already signed in on this computer (the OpenBots app, or another browser) and enter this code:</p>
          <p className="font-mono text-28 font-semibold tracking-[0.14em] text-strong tabular-nums enter-rise" data-testid="connect-browser-code">
            {ask.request.code}
          </p>
          <p className="inline-flex items-center gap-1.5 text-xs text-faint tabular-nums" role="status">
            <Spinner className="size-3" /> Waiting for it · {left}
          </p>
        </>
      ) : ask.kind === "asking" || ask.kind === "connecting" ? (
        <p className="inline-flex items-center gap-2 text-13.5 text-muted-foreground" role="status">
          <Spinner className="size-4" /> {ask.kind === "asking" ? "Getting a code…" : "Connecting…"}
        </p>
      ) : ask.kind === "ended" ? (
        <>
          <p className="text-13.5 text-muted-foreground max-md:text-15" data-testid="connect-browser-ended" role="status">
            {ask.text}
          </p>
          <Button className={cn("rounded-full px-4", PHONE_TAP)} data-testid="connect-browser-again" onClick={again} size="sm">
            Get a new code
          </Button>
        </>
      ) : null}
      <div className={cn("grid w-full gap-1.5", !commandOnly && "mt-2 border-t border-border-soft pt-4")}>
        <p className="text-12.5 text-muted-foreground max-md:text-14">{commandOnly ? "To connect this browser, run this on the computer your Bots live on, then open the link it prints here:" : "Nothing signed in yet? Run this on this computer and open the link it prints:"}</p>
        <CommandLine className="text-left" command={props.command} />
      </div>
    </div>
  );
}
