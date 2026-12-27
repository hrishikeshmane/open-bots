/**
 * `/welcome`: setup as ONE calm screen (bot-kit `setupScreen`): only what still keeps Bots from
 * running, one thing and one action at a time, in plain words. Reaching your computer first, then
 * the Connect Claude card (install, sign in), then anything else (the commands' safety check). The
 * moment nothing blocks it opens the first Bot's chat (or Home) by itself; when everything is ready
 * it never shows. Every check is one tap away in Settings › Advanced › Diagnostics.
 */
import { useAtomValue } from "@effect/atom-react";
import { isLockedDownCheck, LOCKED_DOWN_HINT, LOCKED_DOWN_SUMMARY, LOCKED_DOWN_TITLE } from "@open-bots/bot-kit/bots";
import { botsClaudeNeed, firstSentence, isRefusedBwrapSummary, SANDBOX_APPARMOR_SUMMARY, SANDBOX_FOLDER_TOO_LONG_SUMMARY, SANDBOX_TIMED_OUT_SUMMARY, setupScreen, wizardTitle, type ReadinessCheck } from "@open-bots/bot-kit/readiness";
import { Button } from "@open-bots/bot-ui/components/button";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import type { EnvironmentId } from "@open-bots/t3-adapter";
import { Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { botPath } from "../../app/shell/selection";

import { t3 } from "../../connection/client";
import { useLauncherControl } from "../../connection/control";
import { useBotDirectory } from "../../lib/bots";
import { writePrefs } from "../../lib/prefs";
import { toast } from "../../lib/toast";
import { DeleteUnusedBotLink, useBotToDelete } from "../bots/DeleteUnusedBotLink";
import { FirstBotOffer } from "../bots/FirstBotOffer";
import { useOpenBotStart } from "../bots/OpenBotStarter";
import { takeJustPaired } from "../connection/firstRun";
import { CommandLine, PHONE_TAP } from "../connection/ui";
import { useLandingBot } from "../home/useLandingBot";
import { ConnectClaude } from "./ConnectClaude";
import { ActionButton } from "./ReadinessChecklist";
import { useReadiness } from "./useReadiness";

/** The sandbox guide, for a computer where OpenBots' own copies of the tools can't run (setup.mjs SANDBOX_GUIDE_URL). */
const SANDBOX_GUIDE = "https://github.com/hrishikeshmane/open-bots/blob/main/docs/guide/sandbox-without-root.md";

/** The install guide's section on another state folder: for a folder too deep for the sandbox. */
const STATE_DIR_GUIDE = "https://github.com/hrishikeshmane/open-bots/blob/main/docs/guide/install.md#another-state-dir";

/** The guide's AppArmor section: what the one sudo step changes and how to undo it. */
const APPARMOR_GUIDE = "https://github.com/hrishikeshmane/open-bots/blob/main/docs/guide/troubleshooting.md#ubuntu-apparmor-blocks-the-sandbox";
const OLD_BWRAP_GUIDE = "https://github.com/hrishikeshmane/open-bots/blob/main/docs/guide/troubleshooting.md#the-sandbox-tool-claude-code-runs-has-a-known-flaw";

/** How long "Connected" stays before the chat opens: long enough to read, short enough not to wait. */
const CONNECTED_HOLD_MS = 1200;

/** Plain words for what blocks, by check (no plumbing words); anything else in its own title and summary. */
const FIX_WORDS: Readonly<Record<string, { readonly title: string | ((check: ReadinessCheck) => string); readonly line: (check: ReadinessCheck) => string }>> = {
  server: { title: "Can't reach your computer", line: () => "OpenBots on your computer isn't answering. This page reconnects by itself once it is." },
  control: {
    title: "Connect this browser",
    // pair-control: this browser has no sign-in to the launcher (a pairing code connects the chats
    // only) or a refused one; only a link from the pair command carries it, so the screen shows that command.
    line: (check) =>
      check.action !== "pair-control"
        ? check.status === "error"
          ? "OpenBots on your computer isn't answering this page."
          : "This browser needs to be connected to OpenBots on your computer first."
        : check.status === "error"
          ? "OpenBots on your computer no longer accepts this browser. Run this on your computer and open the link it prints."
          : "This browser reaches your chats, but not your Bots yet. Run this on your computer and open the link it prints.",
  },
  sandbox: {
    title: (check) => (check.summary === SANDBOX_TIMED_OUT_SUMMARY ? "Your Bots' commands weren't checked in time" : "Your Bots' commands can't run safely yet"),
    line: (check) =>
      check.summary === SANDBOX_TIMED_OUT_SUMMARY
        ? "Your computer may be busy, so the safety check didn't finish. Run this on it to check again, and this page moves on by itself."
        : check.summary === SANDBOX_APPARMOR_SUMMARY
        ? "Your computer's AppArmor blocks the sandbox they run in. Run this on it once, then openbots setup, and this page moves on by itself. It lets only OpenBots' own sandbox tool through."
        : check.summary === SANDBOX_FOLDER_TOO_LONG_SUMMARY
          ? `The folder OpenBots keeps its data in is too deep for the sandbox they run in. ${firstSentence(check.hint).replaceAll("`", "")}`
          : isRefusedBwrapSummary(check.summary)
            ? check.commands.length > 0
              ? "Your computer's own sandbox tool is too old, or doesn't say its version. Run this on it once, then openbots setup, and this page moves on by itself. It puts OpenBots' own copy ahead and changes nothing else."
              : `Your computer's own sandbox tool is too old, or doesn't say its version. ${firstSentence(check.hint).replaceAll("`", "")}`
          : "A tool your Bots need to run commands safely is missing on your computer. Run this on it once, and this page moves on by itself.",
  },
};

export function SetupScreen() {
  const navigate = useNavigate();
  const { report, probe, environment, health, codexProbe } = useReadiness();
  const directory = useBotDirectory();
  const environmentId = environment?.environmentId ?? null;
  const screen = setupScreen(report);
  const hasToken = useLauncherControl(environmentId) !== null;
  const status = useAtomValue(t3.bots.providerStatusAtom(environmentId));
  const need = botsClaudeNeed(status);
  // Codex on this computer and no Claude Code: the card says Codex works too, one tap away (CodexInstead).
  const codexLogin = need === "install" && codexProbe.state === "ok" && codexProbe.info.codex !== null && codexProbe.info.loginCommand !== "" ? codexProbe.info.loginCommand : null;
  // Its sign-in is there already (the person's own Codex sign-in, or the Bots'): no step for it.
  const codexLoginCheck = report.checks.find((each) => each.id === "codex-bots-login");
  const codexSignedIn = codexLoginCheck?.status === "ok" || (codexProbe.state === "ok" && codexProbe.info.sharedSignIn && codexLoginCheck?.status !== "error");
  // Everything has answered once: only then may the screen decide it isn't needed.
  const answered =
    health.state === "connected"
      ? (probe.state === "ok" || probe.state === "unreachable" || probe.state === "unauthorized" || probe.state === "error" || (probe.state === "missing" && !hasToken)) && screen.kind !== "checking" && directory.status !== "loading"
      : health.state !== "connecting" && health.state !== "syncing";
  // Shown once something blocked; from then on it stays until done, Not now, or a Bot is made.
  const [shown, setShown] = useState(false);
  const landing = useLandingBot();
  const toBot = landing ? botPath(landing) : null;
  // No Bots yet: OpenBot is made and opened (OpenBotStarter), so the screen waits for it.
  const openBot = useOpenBotStart().due;
  // Opened by a pairing on an install that already has Bots: straight to them, never through setup.
  const [paired] = useState(takeJustPaired);
  const hadBots = useRef<boolean | null>(null);
  if (hadBots.current === null && directory.status === "ready") hadBots.current = directory.records.length > 0;
  // Claude was connected here: the card says Connected for a moment before the chat opens.
  const connecting = useRef(false);
  if (screen.kind === "claude") connecting.current = true;
  const announced = useRef(false);

  const finish = useCallback(
    (to?: string) => {
      writePrefs({ welcome: { seenAt: new Date().toISOString() } });
      void navigate({ to: to ?? "/", replace: true });
    },
    [navigate],
  );

  const blocked = screen.kind === "claude" || screen.kind === "fix";
  useEffect(() => {
    if (!answered) return;
    if (blocked) {
      if (paired && !shown && hadBots.current === true) {
        finish(toBot ?? "/");
        return;
      }
      setShown(true);
      return;
    }
    if (toBot === null && openBot) return;
    if (shown && toBot === null) return;
    // The Connect Claude card says Connected itself; anything else fixed here gets the toast.
    if (shown && !announced.current && !connecting.current) {
      announced.current = true;
      toast({ type: "success", title: "You're all set", description: "Your Bots can run now." });
    }
    if (shown && connecting.current) {
      const timer = window.setTimeout(() => finish(toBot ?? "/"), CONNECTED_HOLD_MS);
      return () => window.clearTimeout(timer);
    }
    finish(toBot ?? "/");
    return undefined;
  }, [answered, blocked, shown, toBot, finish, openBot, paired]);

  if (!shown) {
    return (
      <div className="grid flex-1 place-items-center" data-testid="setup-checking">
        <span className="flex items-center gap-2 text-13 text-muted-foreground">
          <Spinner className="size-4" /> Checking your computer…
        </span>
      </div>
    );
  }

  const info = probe.state === "ok" ? probe.info : null;
  // Once Claude is connected the screen only says so: nothing left to skip.
  const showLinks = blocked || !connecting.current;
  let body: React.ReactNode;
  if (screen.kind === "fix") body = <FixOne check={screen.check} environmentId={environmentId} httpBaseUrl={environment?.httpBaseUrl ?? null} />;
  else if (screen.kind === "claude" || (connecting.current && (toBot !== null || openBot))) {
    body = <ConnectClaude connectedLine={toBot === null && openBot ? "Getting your first Bot ready…" : "Opening your Bot…"} environmentId={environmentId} loginCommand={info?.loginCommand ?? "claude"} need={screen.kind === "claude" ? need : "ready"} />;
  } else if (toBot === null && openBot) {
    body = (
      <p className="flex items-center gap-2 text-14 text-muted-foreground" data-testid="setup-openbot" role="status">
        <Spinner className="size-4" /> Getting your first Bot ready…
      </p>
    );
  } else body = <FirstBotOffer onCreated={() => writePrefs({ welcome: { seenAt: new Date().toISOString() } })} />;

  return (
    <main className="grid flex-1 place-items-center overflow-y-auto px-5 py-10 max-md:px-4" data-step={screen.kind} data-testid="setup-wizard">
      <div className="grid w-full max-w-[28rem] justify-items-center gap-8 enter-rise-lg">
        {body}
        {screen.kind === "claude" && codexLogin !== null ? <CodexInstead loginCommand={codexSignedIn ? null : codexLogin} /> : null}
        {showLinks ? (
        <nav aria-label="Setup" className="flex items-center gap-1 text-13 text-muted-foreground max-md:text-14">
          <button className="min-h-9 rounded-md px-2 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring touch:min-h-11" data-testid="wizard-skip" onClick={() => finish(toBot ?? "/")} type="button">
            Not now
          </button>
          <span aria-hidden="true">·</span>
          <Link className="inline-flex min-h-9 items-center rounded-md px-2 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring touch:min-h-11" data-testid="wizard-all-checks" hash="diagnostics" onClick={() => writePrefs({ welcome: { seenAt: new Date().toISOString() } })} to="/settings">
            Details
          </Link>
        </nav>
        ) : null}
      </div>
    </main>
  );
}

/**
 * Codex is here and Claude Code isn't (onboarding-2: the card offered only Connect Claude, and the
 * Codex path lived in the README alone). One quiet line; its steps one tap away. `loginCommand` null:
 * Codex is signed in already.
 */
function CodexInstead(props: { readonly loginCommand: string | null }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="grid w-full max-w-[24rem] justify-items-center gap-3 text-center" data-testid="setup-codex">
      <button
        aria-expanded={open}
        className="min-h-9 rounded-md px-2 text-13 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring touch:min-h-11 max-md:text-14"
        data-testid="setup-codex-toggle"
        onClick={() => setOpen((was) => !was)}
        type="button"
      >
        Codex is on this computer. Use it instead?
      </button>
      {open ? (
        <div className="grid w-full gap-2 text-13 text-muted-foreground max-md:text-14" data-testid="setup-codex-steps">
          {props.loginCommand === null ? (
            <p className="text-pretty">Codex is signed in, and your Bots can use that. Press Not now, and make a Bot with New Bot › Start blank › Bots (Codex).</p>
          ) : (
            <>
              <p className="text-pretty">Sign Codex in for your Bots once, in a terminal on this computer:</p>
              <CommandLine className="w-full text-start" command={props.loginCommand} />
              <p className="text-pretty">Then press Not now, and make a Bot with New Bot › Start blank › Bots (Codex).</p>
            </>
          )}
        </div>
      ) : null}
    </section>
  );
}

/** One thing other than Claude that blocks, in plain words, with its one action. */
function FixOne(props: { readonly check: ReadinessCheck; readonly environmentId: EnvironmentId | null; readonly httpBaseUrl: string | null }) {
  const { check } = props;
  // Every Bot locked down (more Bots than OpenBots can keep apart): nothing is missing or to install;
  // the chat's blocker says the same (bot-kit runBlocker.ts).
  const lockedDown = isLockedDownCheck(check);
  const words = lockedDown ? { title: LOCKED_DOWN_TITLE, line: () => `${LOCKED_DOWN_SUMMARY} ${LOCKED_DOWN_HINT}` } : FIX_WORDS[check.id];
  // The way to what it asks: the Delete dialog of the Bot used least recently (features/bots/DeleteUnusedBotLink).
  const toDelete = useBotToDelete(lockedDown);
  const command = check.commands[0] ?? null;
  return (
    <section aria-labelledby="setup-fix-title" className="grid justify-items-center gap-4 text-center" data-check={check.id} data-testid="setup-fix">
      <div className="grid justify-items-center gap-1.5">
        <h1 className="text-20 font-semibold tracking-[-0.01em] text-strong max-md:text-22" id="setup-fix-title">
          {check.action === "pair-control" && check.status === "warning" ? "Finish connecting this browser" : (typeof words?.title === "function" ? words.title(check) : (words?.title ?? wizardTitle(check)))}
        </h1>
        <p className="max-w-[36ch] text-14 text-pretty break-words text-muted-foreground max-md:text-15">{words ? words.line(check) : [check.summary, check.hint].filter(Boolean).join(" ")}</p>
      </div>
      {check.action === "pair-control" ? (
        <>
          {command !== null ? <CommandLine className="w-full max-w-[24rem] text-start" command={command} /> : null}
          <Button className={PHONE_TAP} render={<Link to="/connect" />} size="lg">
            Paste the link
          </Button>
        </>
      ) : check.action !== null && check.action !== "refresh-bots" ? (
        <ActionButton environmentId={props.environmentId} httpBaseUrl={props.httpBaseUrl} item={check} />
      ) : null}
      {command !== null && check.action !== "pair-control" ? <CommandLine className="w-full max-w-[24rem] text-start" command={command} /> : null}
      {/* The command installs OpenBots' own copies; where those can't run (setup already tried them), the guide has the other ways. */}
      {check.id === "sandbox" && check.summary === SANDBOX_APPARMOR_SUMMARY ? (
        <a className="rounded-md px-1 text-13 text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring max-md:text-14" data-testid="setup-fix-guide" href={APPARMOR_GUIDE} rel="noreferrer" target="_blank">
          What this changes, and how to undo it
        </a>
      ) : check.id === "sandbox" && isRefusedBwrapSummary(check.summary) ? (
        <a className="rounded-md px-1 text-13 text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring max-md:text-14" data-testid="setup-fix-guide" href={OLD_BWRAP_GUIDE} rel="noreferrer" target="_blank">
          Why, what this changes, and how to undo it
        </a>
      ) : toDelete !== null ? (
        <DeleteUnusedBotLink look="button" slug={toDelete} testId="setup-fix-delete" />
      ) : check.id === "sandbox" && check.summary === SANDBOX_FOLDER_TOO_LONG_SUMMARY ? (
        <a className="rounded-md px-1 text-13 text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring max-md:text-14" data-testid="setup-fix-guide" href={STATE_DIR_GUIDE} rel="noreferrer" target="_blank">
          How to give it another folder
        </a>
      ) : check.id === "sandbox" && !lockedDown && check.summary !== SANDBOX_TIMED_OUT_SUMMARY ? (
        <a className="rounded-md px-1 text-13 text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring max-md:text-14" data-testid="setup-fix-guide" href={SANDBOX_GUIDE} rel="noreferrer" target="_blank">
          If it says they can't run here, see the other ways
        </a>
      ) : null}
    </section>
  );
}
