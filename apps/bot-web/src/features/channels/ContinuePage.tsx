/**
 * /channels/continue?s=<link> (docs/hld/channels.md §3.4): the "Tap to continue" link a Bot sends
 * in Slack or Telegram once its session has ended (Telegram's links start `telegram.`). The link is
 * not a credential: Continue re-arms only through this device's own launcher pairing
 * (`POST /v1/channels/<surface>/session { link, held }`). What came in meanwhile is listed first
 * (`GET /v1/channels/<surface>/held?link=`) with Send them / Discard, so nothing runs unseen; with
 * nothing waiting, one Continue.
 * `s` is read once and stripped from the address bar and the history at once (as /pair does).
 */
import type { ChannelHeld, ChannelHeldChoice } from "@open-bots/bot-kit/control";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { CheckIcon, SendIcon, SlackIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { launcherControlClient } from "../../connection/control";
import { continueBadLink, continueHowToPair, continueLine, CONTINUE_NOT_PAIRED, continueResultText, continueTitle, surfaceOfLink } from "./copy";
import { HeldChoices, HeldList } from "./HeldMessages";

/** The link a continue address carries, or "" (bounded: it is a nonce and a signature). */
export function linkFromSearch(search: string): string {
  return (new URLSearchParams(search).get("s") ?? "").trim().slice(0, 512);
}

type Phase =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly held: ChannelHeld["messages"]; readonly busy: ChannelHeldChoice | "continue" | null }
  | { readonly kind: "done"; readonly ok: boolean; readonly text: string };

/** The way out of a page that couldn't continue: Home, and Settings › Notifications › Channels where this device can open it. */
function WayOut(props: { readonly settings: boolean }) {
  const link = "text-[14px] text-muted-foreground underline underline-offset-2 hover:text-foreground max-md:inline-flex max-md:min-h-11 max-md:items-center";
  return (
    <div className="flex flex-wrap justify-center gap-x-5" data-testid="channels-continue-way-out">
      <Link className={link} to="/">
        Go to Home
      </Link>
      {props.settings ? (
        <Link className={link} hash="channels" to="/settings">
          Settings › Notifications › Channels
        </Link>
      ) : null}
    </div>
  );
}

export function ContinuePage() {
  const link = useRef<string | null>(null);
  if (link.current === null && typeof window !== "undefined") link.current = linkFromSearch(window.location.search);
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  useEffect(() => {
    // The link stays in memory only: out of the address bar and the history.
    const url = new URL(window.location.href);
    if (url.searchParams.has("s")) {
      url.searchParams.delete("s");
      window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    }
  }, []);
  // Which surface sent the link, read once with it (a spent link is cleared, the surface stays).
  const surface = useRef(surfaceOfLink(link.current ?? "")).current;
  const client = launcherControlClient();
  const missing = client === null ? CONTINUE_NOT_PAIRED : link.current === "" ? continueBadLink(surface) : null;
  // What waited while the session was off, read before anything runs (nothing runs unseen).
  const readHeld = async () => {
    if (client === null || !link.current) return;
    const result = await client.channels.held(surface, link.current);
    if (result.ok) return setPhase({ kind: "ready", held: result.value.messages, busy: null });
    // An older launcher has no list: one Continue, as before.
    if (result.status === 404) return setPhase({ kind: "ready", held: [], busy: null });
    setPhase({ kind: "done", ...continueResultText(result, surface) });
  };
  useEffect(() => {
    if (missing === null) void readHeld();
  }, []);
  const choose = async (choice: ChannelHeldChoice | null) => {
    if (client === null || !link.current || phase.kind !== "ready") return;
    setPhase({ ...phase, busy: choice ?? "continue" });
    // Only the messages shown here move; one that came in since stays held (Settings lists it).
    const result = await client.channels.arm(surface, link.current, choice ?? undefined, phase.held.map((message) => message.key));
    // More came in since the list was read: show them, and ask again.
    if (!result.ok && result.code === "held_choice_required") return void readHeld();
    setPhase({ kind: "done", ...continueResultText(result, surface) });
    // A link works once: a second press could only fail.
    if (result.ok) link.current = "";
  };
  const done = phase.kind === "done" ? phase : null;
  const ready = phase.kind === "ready" ? phase : null;
  const failed = missing !== null || (done !== null && !done.ok);
  return (
    <div
      className="grid min-h-dvh place-items-center bg-canvas px-6 py-10 pt-[max(2.5rem,env(safe-area-inset-top))] pb-[max(2.5rem,env(safe-area-inset-bottom))]"
      data-phase={done ? (done.ok ? "ok" : "failed") : missing ? "unavailable" : ready !== null && ready.busy !== null ? "busy" : phase.kind}
      data-surface={surface}
      data-testid="channels-continue-page"
    >
      <div className="grid w-full max-w-sm justify-items-center gap-4 text-center">
        <span className={cn("grid size-14 place-items-center rounded-2xl bg-control text-foreground [&_svg]:size-6", done?.ok && "enter-rise")}>{done?.ok ? <CheckIcon /> : surface === "telegram" ? <SendIcon /> : <SlackIcon />}</span>
        {done || missing ? (
          <div className="grid gap-1.5" data-testid="channels-continue-result" role={failed ? "alert" : "status"}>
            <p className="text-[17px] font-semibold text-strong">{done?.text ?? missing}</p>
            {/* Not paired: how this device gets paired (the design note: the page offered no way). */}
            {(done?.text ?? missing) === CONTINUE_NOT_PAIRED ? (
              <>
                <p className="text-[15px] leading-relaxed text-muted-foreground" data-testid="channels-continue-how-to-pair">
                  {continueHowToPair(surface)}
                </p>
                <Link className="justify-self-center text-[15px] font-medium text-strong underline underline-offset-2 max-md:inline-flex max-md:min-h-11 max-md:items-center" data-testid="channels-continue-pair-phone" to="/pair/phone">
                  Connect this phone
                </Link>
              </>
            ) : null}
          </div>
        ) : (
          <>
            <h1 className="text-[20px] font-semibold text-strong">{continueTitle(surface)}</h1>
            {ready === null ? (
              <Spinner className="size-5 text-muted-foreground" />
            ) : (
              <>
                {ready.held.length > 0 ? <HeldList messages={ready.held} surface={surface} /> : <p className="text-[15px] leading-relaxed text-muted-foreground">{continueLine(surface)}</p>}
                <HeldChoices busy={ready.busy} count={ready.held.length} onChoose={(choice) => void choose(choice)} tall />
                {/* The way out, in the held dialog's words: nothing moves. */}
                <Link className="text-[14px] text-muted-foreground underline underline-offset-2 hover:text-foreground max-md:inline-flex max-md:min-h-11 max-md:items-center" data-testid="channels-continue-not-now" to="/">
                  Not now
                </Link>
              </>
            )}
          </>
        )}
        {done?.ok ? (
          <Link className="text-[14px] text-muted-foreground underline underline-offset-2 hover:text-foreground max-md:inline-flex max-md:min-h-11 max-md:items-center" to="/">
            Open OpenBots
          </Link>
        ) : failed ? (
          <WayOut settings={client !== null} />
        ) : null}
      </div>
    </div>
  );
}
