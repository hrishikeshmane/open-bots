/**
 * "Connect Claude": the one card setup shows while Claude keeps the Bots from running. One button
 * does what comes first and carries on by itself: sets the Bots up, installs Claude Code into
 * OpenBots' own folder (the download's real progress), then signs in with Claude's own page (opened
 * for you, with the code field it may ask for, Copy link and "Try another way" after a while), and
 * says Connected. T3's 12 s readiness probe stays the judge of "connected" (`need`); the launcher's
 * `/v1/providers/claude` only says how the install and the sign-in are going.
 */
import { connectClaudeStep, downloadLine, type BotsClaudeNeed, type ConnectClaudeStep } from "@open-bots/bot-kit/readiness";
import type { ClaudeSetupState } from "@open-bots/bot-kit/control";
import { Button } from "@open-bots/bot-ui/components/button";
import { Input } from "@open-bots/bot-ui/components/input";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { cn } from "@open-bots/bot-ui/lib/utils";
import type { EnvironmentId } from "@open-bots/t3-adapter";
import { CheckIcon, CopyIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { launcherControlClient, useLauncherControl } from "../../connection/control";
import { recheck, setUpBots } from "../connection/launcher";
import { CommandLine, PHONE_TAP } from "../connection/ui";
import { ClaudeSignInAction, useSignInProbe } from "./ClaudeSignIn";

/** How often the launcher is asked how the install or sign-in goes: often while one runs, rarely otherwise. */
const BUSY_POLL_MS = 1000;
const IDLE_POLL_MS = 5000;
/** "Try another way" shows once the sign-in page has waited this long. */
export const OTHER_WAY_AFTER_MS = 20_000;
/** After Claude Code is installed, T3 gets this long to find it before the sign-in starts anyway. */
const FIND_AFTER_INSTALL_MS = 20_000;

/** The launcher's install and sign-in, read while the card is on screen (null until it answers, or on a launcher without it). */
function useClaudeSetup(environmentId: EnvironmentId | null, chain: boolean) {
  const control = useLauncherControl(environmentId);
  const [state, setState] = useState<ClaudeSetupState | null>(null);
  const [unsupported, setUnsupported] = useState(false);
  const fast = chain || running(state);
  const read = useCallback(async () => {
    const client = launcherControlClient(control);
    if (client === null) return;
    const result = await client.claudeSetup.get();
    if (result.ok) setState(result.value);
    else if (result.status === 404) setUnsupported(true);
  }, [control]);
  useEffect(() => {
    void read();
    const timer = window.setInterval(() => {
      if (!document.hidden) void read();
    }, fast ? BUSY_POLL_MS : IDLE_POLL_MS);
    return () => window.clearInterval(timer);
  }, [read, fast]);
  return { state, setState, unsupported, control };
}

const running = (state: ClaudeSetupState | null) => state !== null && (["downloading", "checking"].includes(state.install.phase) || ["starting", "waiting", "checking"].includes(state.signIn.phase));

export function ConnectClaude(props: {
  readonly environmentId: EnvironmentId | null;
  readonly need: BotsClaudeNeed;
  /** The command that opens Claude Code in a terminal (the launcher's), for "Try another way". */
  readonly loginCommand: string;
  /** A line under Connected while the next screen gets ready. */
  readonly connectedLine?: string;
}) {
  const { environmentId, need } = props;
  // After a click the card carries on by itself: set up → install → sign in.
  const [chain, setChain] = useState(false);
  const live = useClaudeSetup(environmentId, chain && need !== "ready");
  const state = live.state;
  const step = connectClaudeStep({ need, setup: state });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const popup = useRef<Window | null>(null);
  const [opened, setOpened] = useState(false);
  const chainedSignIn = useRef(false);
  const installedAt = useRef<number | null>(null);

  // While Claude is being connected, T3 is asked to look again every 12 s; at once when the launcher says it is installed or signed in.
  useSignInProbe(environmentId, step.kind !== "start" && step.kind !== "connected");
  const signInPhase = state?.signIn.phase ?? "idle";
  const installPhase = state?.install.phase ?? "idle";
  useEffect(() => {
    if (signInPhase === "connected" || installPhase === "ready") void recheck(environmentId);
  }, [signInPhase, installPhase, environmentId]);

  const client = () => launcherControlClient(live.control);
  const startSignIn = useCallback(
    async (prepared: Window | null) => {
      const control = launcherControlClient(live.control);
      if (control === null) return;
      popup.current = prepared;
      setOpened(false);
      const result = await control.claudeSetup.signIn();
      if (result.ok) live.setState(result.value);
      else {
        prepared?.close();
        setError(result.error);
      }
    },
    [live],
  );

  // Installed by the click: once T3 finds it (or after a while anyway), the sign-in follows.
  useEffect(() => {
    if (!chain || chainedSignIn.current || need === "ready") return;
    if (installPhase !== "ready" && !(state?.installed && need === "sign-in")) return;
    installedAt.current ??= Date.now();
    const go = () => {
      if (chainedSignIn.current) return;
      chainedSignIn.current = true;
      void startSignIn(null);
    };
    if (need === "sign-in") return go();
    const wait = window.setTimeout(go, Math.max(0, FIND_AFTER_INSTALL_MS - (Date.now() - installedAt.current)));
    return () => window.clearTimeout(wait);
  }, [chain, need, installPhase, state?.installed, startSignIn]);

  // The sign-in page, opened in the tab the click prepared.
  const url = step.kind === "browser" ? step.url : null;
  useEffect(() => {
    if (url === null || popup.current === null) return;
    const tab = popup.current;
    popup.current = null;
    if (tab.closed) return;
    tab.opener = null;
    tab.location.href = url;
    setOpened(true);
  }, [url]);
  useEffect(() => {
    if (step.kind === "failed" || step.kind === "connected") {
      popup.current?.close();
      popup.current = null;
    }
  }, [step.kind]);

  const begin = async (then: "set-up" | "install" | "sign-in") => {
    setError(null);
    // A tab opened by the click itself, so no blocker stops it; the sign-in page loads into it.
    const prepared = then === "sign-in" ? window.open("", "_blank") : null;
    setBusy(true);
    chainedSignIn.current = then === "sign-in";
    setChain(true);
    try {
      if (then === "set-up") {
        if (environmentId === null) return;
        const result = await setUpBots(environmentId);
        if (!result.ok) {
          setError(result.error);
          return;
        }
        const now = await client()?.claudeSetup.get();
        if (now?.ok) live.setState(now.value);
        if (now?.ok && !now.value.installed) await install();
        return;
      }
      if (then === "install") return await install();
      await startSignIn(prepared);
    } finally {
      setBusy(false);
    }
  };
  const install = async () => {
    const result = await client()?.claudeSetup.install();
    if (result?.ok) live.setState(result.value);
    else if (result) setError(result.status === 404 ? "OpenBots on your computer is too old to install Claude Code. Install it yourself, and OpenBots picks it up." : result.error);
  };
  const cancel = async () => {
    popup.current?.close();
    popup.current = null;
    chainedSignIn.current = true;
    const result = await client()?.claudeSetup.cancel();
    if (result?.ok) live.setState(result.value);
  };

  return (
    <section aria-labelledby="connect-claude-title" className="grid justify-items-center gap-5 text-center" data-step={step.kind} data-testid="connect-claude">
      <ClaudeMark connected={step.kind === "connected"} />
      <div className="grid gap-1.5">
        <h1 className="text-[20px] font-semibold tracking-[-0.01em] text-strong max-md:text-[22px]" id="connect-claude-title" tabIndex={-1}>
          {step.kind === "connected" ? "Connected" : "Connect Claude"}
        </h1>
        <p className="max-w-[34ch] text-[14px] text-pretty text-muted-foreground max-md:text-[15px]">
          {step.kind === "connected" ? (props.connectedLine ?? "Your Bots can think now.") : "Your Bots think with Claude. Connect it once and they're ready."}
        </p>
      </div>
      {/* Each step swaps in with a short fade: the card changes, it doesn't jump. */}
      <div aria-live="polite" className="grid w-full max-w-[22rem] justify-items-center gap-3 enter-fade" key={step.kind}>
        <StepBody busy={busy} cancel={cancel} error={error} live={live} loginCommand={props.loginCommand} begin={begin} environmentId={environmentId} opened={opened} step={step} unsupported={live.unsupported} />
      </div>
    </section>
  );
}

function StepBody(props: {
  readonly step: ConnectClaudeStep;
  readonly busy: boolean;
  readonly error: string | null;
  readonly opened: boolean;
  readonly unsupported: boolean;
  readonly loginCommand: string;
  readonly environmentId: EnvironmentId | null;
  readonly live: ReturnType<typeof useClaudeSetup>;
  readonly begin: (then: "set-up" | "install" | "sign-in") => Promise<void>;
  readonly cancel: () => Promise<void>;
}) {
  const { step } = props;
  const errorLine = props.error ? (
    <p className="text-[13px] text-destructive-foreground max-md:text-[14px]" data-testid="connect-claude-error" role="alert">
      {props.error}
    </p>
  ) : null;
  switch (step.kind) {
    case "start":
      return (
        <>
          <Button className={cn("min-w-44", PHONE_TAP)} data-testid="connect-claude-start" disabled={props.busy} onClick={() => void props.begin(step.then)} size="lg">
            {props.busy ? <Spinner className="size-4" /> : null}
            Connect Claude
          </Button>
          <p className="text-[13px] text-muted-foreground max-md:text-[14px]">{step.then === "sign-in" ? "You'll sign in to your Claude account in your browser." : "OpenBots gets Claude Code for your Bots, then you sign in."}</p>
          {errorLine}
          {props.unsupported || props.error ? <OtherWay environmentId={props.environmentId} loginCommand={props.loginCommand} url={null} /> : null}
        </>
      );
    case "downloading": {
      const fraction = step.totalBytes ? Math.min(1, step.receivedBytes / step.totalBytes) : 0;
      return (
        <div className="grid w-full gap-2" data-testid="connect-claude-download">
          <div
            aria-label="Getting Claude Code"
            aria-valuemax={100}
            aria-valuemin={0}
            aria-valuenow={Math.round(fraction * 100)}
            className="h-1.5 w-full overflow-hidden rounded-full bg-control"
            role="progressbar"
          >
            {/* Constant motion: linear, and short, so it follows the bytes. */}
            <div className="h-full origin-left rounded-full bg-strong transition-transform duration-(--duration-color) ease-linear motion-reduce:transition-none" style={{ transform: `scaleX(${fraction})` }} />
          </div>
          <p className="flex justify-between gap-3 text-[13px] text-muted-foreground tabular-nums max-md:text-[14px]">
            <span>Getting Claude Code…</span>
            <span>{downloadLine(step.receivedBytes, step.totalBytes)}</span>
          </p>
        </div>
      );
    }
    case "verifying":
      return <Waiting text="Checking the download…" />;
    case "opening":
      return (
        <>
          <Waiting text="Opening Claude's sign-in…" />
          <Button className={PHONE_TAP} data-testid="connect-claude-cancel" onClick={() => void props.cancel()} size="sm" variant="ghost-muted">
            Cancel
          </Button>
        </>
      );
    case "browser":
      return <BrowserStep cancel={props.cancel} environmentId={props.environmentId} live={props.live} loginCommand={props.loginCommand} needsCode={step.needsCode} opened={props.opened} url={step.url} />;
    case "confirming":
      return <Waiting text="Checking your sign-in…" />;
    case "failed":
      return (
        <>
          <div className="grid gap-1" data-testid="connect-claude-failed" role="alert">
            <p className="text-[14px] font-medium text-strong max-md:text-[15px]">{step.message}</p>
            <p className="text-[13px] text-muted-foreground max-md:text-[14px]">{step.next}</p>
          </div>
          <Button className={cn("min-w-32", PHONE_TAP)} data-testid="connect-claude-retry" disabled={props.busy} onClick={() => void props.begin(step.retry)} size="lg">
            Try again
          </Button>
          {errorLine}
          {step.retry === "install" ? null : <OtherWay environmentId={props.environmentId} loginCommand={props.loginCommand} url={null} />}
        </>
      );
    case "connected":
      return null;
  }
}

function Waiting(props: { readonly text: string }) {
  return (
    <p className="flex items-center gap-2 text-[13px] text-muted-foreground max-md:text-[14px]" data-testid="connect-claude-waiting" role="status">
      <Spinner className="size-4" /> {props.text}
    </p>
  );
}

/** Waiting for you on Claude's page: the code field it may ask for, or the page itself, as the one primary action. */
function BrowserStep(props: { readonly url: string; readonly needsCode: boolean; readonly opened: boolean; readonly loginCommand: string; readonly environmentId: EnvironmentId | null; readonly live: ReturnType<typeof useClaudeSetup>; readonly cancel: () => Promise<void> }) {
  const [code, setCode] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [otherWay, setOtherWay] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setOtherWay(true), OTHER_WAY_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, []);
  const send = async () => {
    const client = launcherControlClient(props.live.control);
    if (client === null || code.trim() === "") return;
    setSending(true);
    setError(null);
    const result = await client.claudeSetup.code(code.trim());
    setSending(false);
    if (result.ok) props.live.setState(result.value);
    else setError(result.error);
  };
  const openPage = (
    <Button className={cn(props.needsCode ? undefined : "min-w-44", PHONE_TAP)} data-testid="connect-claude-open" render={<a href={props.url} rel="noopener noreferrer" target="_blank" />} size={props.needsCode ? "sm" : "lg"} variant={props.needsCode ? "outline" : "default"}>
      {props.opened ? "Open the sign-in page again" : "Open the sign-in page"}
    </Button>
  );
  return (
    <div className="grid w-full justify-items-center gap-3" data-testid="connect-claude-browser">
      <p className="text-[14px] text-strong max-md:text-[15px]">{props.opened ? "Finish signing in on the page that opened." : "Sign in to Claude in your browser."}</p>
      {props.needsCode ? (
        <form
          className="grid w-full gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void send();
          }}
        >
          <label className="text-start text-[13px] text-muted-foreground max-md:text-[14px]" htmlFor="connect-claude-code">
            If the page shows a code, paste it here.
          </label>
          <div className="flex gap-2">
            <Input autoComplete="off" className="min-w-0 flex-1" data-testid="connect-claude-code" id="connect-claude-code" nativeInput onChange={(event) => setCode(event.currentTarget.value)} spellCheck={false} value={code} />
            <Button className={PHONE_TAP} data-testid="connect-claude-code-send" disabled={sending || code.trim() === ""} type="submit">
              {sending ? <Spinner className="size-4" /> : null}
              Continue
            </Button>
          </div>
          {error ? (
            <p className="text-start text-[13px] text-destructive-foreground" role="alert">
              {error}
            </p>
          ) : null}
        </form>
      ) : null}
      <div className="flex flex-wrap items-center justify-center gap-2">
        {openPage}
        <CopyLink url={props.url} />
        <Button className={PHONE_TAP} data-testid="connect-claude-cancel" onClick={() => void props.cancel()} size="sm" variant="ghost-muted">
          Cancel
        </Button>
      </div>
      {otherWay ? <OtherWay environmentId={props.environmentId} loginCommand={props.loginCommand} url={props.url} /> : null}
    </div>
  );
}

function CopyLink(props: { readonly url: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1400);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return (
    <Button className={PHONE_TAP} data-testid="connect-claude-copy" onClick={() => void navigator.clipboard?.writeText(props.url).then(() => setCopied(true))} size="sm" variant="ghost-muted">
      {copied ? <CheckIcon className="text-success" /> : <CopyIcon />}
      {copied ? "Copied" : "Copy link"}
    </Button>
  );
}

/** "Try another way": Claude Code's own sign-in in a terminal (the desktop app opens one). */
function OtherWay(props: { readonly url: string | null; readonly loginCommand: string; readonly environmentId: EnvironmentId | null }) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <button className="min-h-9 rounded-md px-2 text-[13px] text-muted-foreground underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-11 max-md:text-[14px]" data-testid="connect-claude-other-way" onClick={() => setOpen(true)} type="button">
        Try another way
      </button>
    );
  }
  const command = props.loginCommand || "claude";
  return (
    <div className="grid w-full gap-2 rounded-xl bg-control/50 p-3 text-start enter-drop" data-testid="connect-claude-other">
      <p className="text-[13px] text-muted-foreground max-md:text-[14px]">On the computer OpenBots runs on, open a terminal, run this, then type /login. This page moves on by itself.</p>
      <ClaudeSignInAction environmentId={props.environmentId} fallback={<CommandLine command={command} />} probes provider="claude" />
    </div>
  );
}

/** A quiet mark at the top; it becomes a check, with a small pop, once Claude is connected. */
function ClaudeMark(props: { readonly connected: boolean }) {
  return (
    <div aria-hidden="true" className={cn("grid size-12 place-items-center rounded-2xl transition-colors duration-(--duration-color)", props.connected ? "bg-success/12 text-success" : "bg-control text-strong")}>
      {props.connected ? (
        <CheckIcon className="size-6 enter-pop" strokeWidth={2.25} />
      ) : (
        <svg className="size-6" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth={1.75} viewBox="0 0 24 24">
          {/* Our own spark: four strokes, nobody's logo. */}
          <path d="M12 3.5v5M12 15.5v5M3.5 12h5M15.5 12h5M6.2 6.2l3 3M14.8 14.8l3 3M17.8 6.2l-3 3M9.2 14.8l-3 3" />
        </svg>
      )}
    </div>
  );
}
