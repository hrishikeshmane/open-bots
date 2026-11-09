/**
 * `/welcome`: setup as a 3-step wizard, Connect → Sign Bots in → First Bot (simplify-v04 change 7),
 * on T3's `ui/wizard` (copied) over its Dialog, the way T3's WelcomeWizard sits over the workspace.
 * `openbots setup` handles the machine; this shows only what is left. It appears only when
 * something blocks: when every check passes it opens the first Bot's chat (or Home) at once. It
 * shows the failing step only, folds what passed into "N checks passed", and polls while open,
 * so there is no Re-check. The full checklist is Settings › Advanced › Diagnostics.
 */
import { setupWizard, wizardTitle, type ReadinessCheck, type SetupStep } from "@open-bots/bot-kit/readiness";
import { Button } from "@open-bots/bot-ui/components/button";
import { Dialog } from "@open-bots/bot-ui/components/dialog";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { WizardFooter, WizardHeader, WizardPanel, WizardPopup, WizardSteps } from "@open-bots/bot-ui/components/wizard";
import { cn } from "@open-bots/bot-ui/lib/utils";
import type { EnvironmentId } from "@open-bots/t3-adapter";
import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { APP_NAME } from "../../app/version";
import { useLauncherControl } from "../../connection/control";
import { useBotDirectory } from "../../lib/bots";
import { writePrefs } from "../../lib/prefs";
import { useOpenBotStart } from "../bots/OpenBotStarter";
import { FirstBotOffer } from "../bots/FirstBotOffer";
import { takeJustPaired } from "../connection/firstRun";
import { useLandingBot } from "../home/useLandingBot";
import { recheck } from "../connection/launcher";
import { toast } from "../../lib/toast";
import { CommandLine, launcherCli, PHONE_TAP, StatusGlyph } from "../connection/ui";
import { ActionButton } from "./ReadinessChecklist";
import { useReadiness } from "./useReadiness";

/** How often the open wizard reads the launcher again, and asks the server to probe the Bots' sign-in. */
const LOGIN_PROBE_MS = 12_000;

/** One line under the title; Connect's rows speak for themselves (calm, review r1). */
const STEP_LINES: Readonly<Record<SetupStep["id"], string | undefined>> = {
  connect: undefined,
  "sign-in": "Your Bots sign in to Claude with a login of their own, never yours.",
  "first-bot": "OpenBot is your assistant. One tap makes it and opens its chat.",
};

/** The dialog opens on its title (made focusable here), not on the first link or button. */
const focusTitle = (): HTMLElement | boolean => {
  const title = document.querySelector<HTMLElement>("[data-testid=setup-wizard] [data-slot=dialog-title]");
  if (title === null) return true;
  title.tabIndex = -1;
  title.style.outline = "none";
  return title;
};

/**
 * On the sign-in step, while the tab is visible, T3 is asked to probe the Bots' login every 12 s:
 * a sign-in in a terminal is nothing the launcher or T3 hears about by itself. Everything else
 * the wizard shows arrives on the launcher's stream.
 */
function useSignInProbe(environmentId: EnvironmentId | null, active: boolean) {
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) void recheck(environmentId);
    }, LOGIN_PROBE_MS);
    return () => window.clearInterval(timer);
  }, [environmentId, active]);
}

/** Actions whose button is the fix itself (Set up, Connect, Pair): the row needs no hint beside it. */
const FIX_BUTTONS: ReadonlySet<string> = new Set(["ensure-bots", "ensure-codex-bots", "connect", "pair-control"]);

function StepRow(props: { readonly item: ReadinessCheck; readonly environmentId: EnvironmentId | null; readonly httpBaseUrl: string | null; readonly next?: boolean }) {
  const { item } = props;
  const waiting = item.status === "pending";
  if (props.next) {
    // One thing at a time: what comes after the first row is one line (it opens once that one is done).
    return (
      <li className="ps-7 text-[13px] text-muted-foreground max-md:text-[14px]" data-next="" data-status={item.status} data-testid={`wizard-check-${item.id}`}>
        <span className="block min-w-0 truncate">Then: {wizardTitle(item)}</span>
      </li>
    );
  }
  return (
    <li className="grid grid-cols-[16px_minmax(0,1fr)] gap-x-3 gap-y-2" data-status={item.status} data-testid={`wizard-check-${item.id}`}>
      {waiting ? <Spinner className="mt-0.5 size-4 text-muted-foreground" /> : <StatusGlyph className="mt-0.5" status={item.status} />}
      <div className="grid min-w-0 gap-2">
        <div className="min-w-0">
          <p className="text-[14px] font-medium text-strong max-md:text-[16px]">{wizardTitle(item)}</p>
          {/* What is wrong and how to fix it, as one paragraph; with a button that is the fix, the button says the rest. */}
          <p className="text-[13px] break-words text-muted-foreground max-md:text-[14px]">
            {item.summary}
            {item.hint && !(item.action !== null && FIX_BUTTONS.has(item.action)) ? ` ${item.hint}` : ""}
          </p>
        </div>
        {item.commands.length > 0 ? (
          <div className="grid gap-1.5">
            {/* One thing to copy (the first, the recommended way); Diagnostics lists every one. */}
            {item.commands.slice(0, 1).map((command) => (
              <CommandLine command={command} key={command} />
            ))}
          </div>
        ) : null}
        {/* No Re-check: the wizard polls. */}
        {item.action === "refresh-bots" || item.action === "refresh-codex-bots" ? null : (
          <ActionButton environmentId={props.environmentId} httpBaseUrl={props.httpBaseUrl} item={item} />
        )}
      </div>
    </li>
  );
}

export function SetupWizard() {
  const navigate = useNavigate();
  const { report, probe, environment, health } = useReadiness();
  const directory = useBotDirectory();
  const environmentId = environment?.environmentId ?? null;
  const wizard = setupWizard(report);
  const hasToken = useLauncherControl(environmentId) !== null;
  // Everything has answered once: only then may the wizard decide it isn't needed.
  const answered =
    health.state === "connected"
      ? (probe.state === "ok" || probe.state === "unreachable" || probe.state === "unauthorized" || probe.state === "error" || (probe.state === "missing" && !hasToken)) && wizard.settled && directory.status !== "loading"
      : health.state !== "connecting" && health.state !== "syncing";
  // Shown once something blocked; from then on it stays until done, skipped, or a Bot is made.
  const [shown, setShown] = useState(false);
  const [showPassed, setShowPassed] = useState(false);
  // The Bot a landing opens (Home's rule: the starred one, else the sidebar's first).
  const landing = useLandingBot();

  const finish = useCallback(
    (to?: string) => {
      writePrefs({ welcome: { seenAt: new Date().toISOString() } });
      void navigate({ to: to ?? "/", replace: true });
    },
    [navigate],
  );

  const blocked = wizard.needed;
  const toBot = landing ? `/bots/${landing}` : null;
  // No Bots yet: OpenBot is made here and opened (OpenBotStarter), so setup waits for it.
  const openBot = useOpenBotStart().due;
  // Opened by a pairing (not from Home's "Finish setting up"): a new browser on an install that
  // already has Bots goes to them, never through setup again; what is left shows on Home.
  const [paired] = useState(takeJustPaired);
  // Whether the install had Bots when this page first read them: OpenBot, made while setup is
  // open, doesn't turn a fresh install into one that was set up before.
  const hadBots = useRef<boolean | null>(null);
  if (hadBots.current === null && directory.status === "ready") hadBots.current = directory.records.length > 0;
  const announced = useRef(false);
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
    // Nothing blocks: straight into the first Bot's chat, or Home (its empty state offers the templates).
    // Once the wizard was on screen and only the first Bot is left, it stays for step 3.
    if (toBot === null && openBot) return;
    if (!shown || toBot !== null) {
      // Setup was on screen and is done now (a Set up, a sign-in): say so before it closes.
      if (shown && !announced.current) {
        announced.current = true;
        toast({ type: "success", title: "You're all set", description: "Your Bots can run now." });
      }
      finish(toBot ?? "/");
    }
  }, [answered, blocked, shown, toBot, finish, openBot, paired]);

  const current = wizard.steps[Math.min(wizard.current, wizard.steps.length - 1)]!;
  useSignInProbe(environmentId, shown && current.id === "sign-in");

  // Esc skips: the Dialog's close calls the latest finish.
  const skipRef = useRef(finish);
  skipRef.current = finish;

  if (!shown) {
    return (
      <div className="grid flex-1 place-items-center" data-testid="setup-checking">
        <span className="flex items-center gap-2 text-[13px] text-muted-foreground">
          <Spinner className="size-4" /> Checking your computer…
        </span>
      </div>
    );
  }

  const { cli } = launcherCli();
  const passed = wizard.passed;
  return (
    // A tap outside never closes setup (T3's WelcomeWizard: disablePointerDismissal); Esc skips, like Skip.
    <Dialog disablePointerDismissal onOpenChange={(open) => (open ? undefined : skipRef.current(toBot ?? "/"))} open>
      <WizardPopup bottomStickOnMobile={false} data-step={current.id} data-testid="setup-wizard" initialFocus={focusTitle} showCloseButton={false}>
        <WizardHeader description={STEP_LINES[current.id]} title={`Set up ${APP_NAME}`}>
          <WizardSteps currentStep={wizard.current} steps={wizard.steps.map((step) => step.title)} />
          {/* T3's steps drop their names below 640px; the current one's name stays readable. */}
          <p className="text-[14px] font-medium text-strong sm:hidden" data-testid="wizard-step-name">
            Step {Math.min(wizard.current, wizard.steps.length - 1) + 1} of {wizard.steps.length}: {current.title}
          </p>
        </WizardHeader>
        <WizardPanel>
          {current.id === "first-bot" && openBot ? (
            <p className="flex items-center gap-2 text-[13px] text-muted-foreground" data-testid="wizard-openbot">
              <Spinner className="size-4" /> Setting up OpenBot…
            </p>
          ) : current.id === "first-bot" ? (
            <FirstBotOffer onCreated={() => writePrefs({ welcome: { seenAt: new Date().toISOString() } })} />
          ) : current.state === "checking" ? (
            <p className="flex items-center gap-2 text-[13px] text-muted-foreground" data-testid="wizard-checking">
              <Spinner className="size-4" /> Checking…
            </p>
          ) : (
            <div className="grid gap-4">
              <ul className="grid gap-4" data-testid="wizard-rows">
                {current.rows.map((item, index) => (
                  <StepRow environmentId={environmentId} httpBaseUrl={environment?.httpBaseUrl ?? null} item={item} key={item.id} next={index > 0} />
                ))}
              </ul>
              {current.id === "sign-in" ? (
                <p className="text-[13px] text-muted-foreground max-md:text-[14px]" data-testid="wizard-sign-in-alt">
                  Or run <code className="font-mono text-[12px] text-foreground">{cli} setup</code> in a terminal: it signs them in for you. This page moves on once they are.
                </p>
              ) : null}
            </div>
          )}
          {/* A safety cue never waits for its own step (simplify-v04 §6 row 12): a sandbox that is off shows here too. */}
          {current.id !== "connect"
            ? wizard.steps[0]!.rows
                .filter((item) => item.status === "warning" || item.status === "error")
                .map((item) => (
                  <p className="mt-4 flex items-start gap-2 text-[13px] text-warning-foreground" data-testid="wizard-safety" key={item.id}>
                    <StatusGlyph className="mt-0.5" status={item.status} />
                    <span>
                      {wizardTitle(item)}: {item.summary}
                    </span>
                  </p>
                ))
            : null}
          {showPassed && passed.length > 0 ? (
            <ul className="mt-4 grid gap-1.5 border-t border-border-soft pt-3" data-testid="wizard-passed-list">
              {passed.map((item) => (
                <li className="flex items-center gap-2 text-[13px] text-muted-foreground" key={item.id}>
                  <StatusGlyph status="ok" />
                  {wizardTitle(item)}
                </li>
              ))}
            </ul>
          ) : null}
        </WizardPanel>
        <WizardFooter
          leading={
            <div className="flex items-center gap-3">
            {passed.length > 0 ? (
              <button
                aria-expanded={showPassed}
                className="flex min-h-9 items-center gap-1 rounded-md px-1 text-[13px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-11"
                data-testid="wizard-passed"
                onClick={() => setShowPassed((value) => !value)}
                type="button"
              >
                {passed.length} check{passed.length === 1 ? "" : "s"} passed
                <ChevronRightIcon className={cn("size-3.5 transition-transform motion-reduce:transition-none", showPassed && "rotate-90")} />
              </button>
            ) : null}
              {/* Every check, always one tap away (Settings › Advanced › Diagnostics). */}
              <Link className="text-[13px] text-muted-foreground underline underline-offset-2 hover:text-foreground max-md:inline-flex max-md:min-h-11 max-md:items-center" data-testid="wizard-all-checks" hash="diagnostics" onClick={() => writePrefs({ welcome: { seenAt: new Date().toISOString() } })} to="/settings">
                All checks
              </Link>
            </div>
          }
        >
          <Button className={PHONE_TAP} data-testid="wizard-skip" onClick={() => finish(toBot ?? "/")} size="sm" variant="outline">
            {current.id === "first-bot" ? "Not now" : "Skip for now"}
          </Button>
        </WizardFooter>
      </WizardPopup>
    </Dialog>
  );
}
