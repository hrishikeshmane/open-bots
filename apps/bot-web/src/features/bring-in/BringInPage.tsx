/** `/bring-in`: bring in what you built in Claude Code and Codex (Settings › General). One screen, one primary button. */
import type { ImportRun } from "@open-bots/bot-kit/importer";
import { Button } from "@open-bots/bot-ui/components/button";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { PageBody, PageHeader } from "../../app/shell/PageHeader";
import { useShell } from "../../app/shell/ShellContext";
import { launcherControlClient } from "../../connection/control";
import { PILL, SECONDARY } from "../settings/rows";
import { OutcomeLines, PlanPreview } from "./parts";
import { useBringIn } from "./useBringIn";

import { appLocale } from "@open-bots/bot-kit/locale";
const day = (iso: string) => new Date(iso).toLocaleDateString(appLocale(), { month: "short", day: "numeric" });

/** The newest run that still made something (for its Undo). */
function useLastRun(refreshKey: unknown): ImportRun | null {
  const [run, setRun] = useState<ImportRun | null>(null);
  useEffect(() => {
    const control = launcherControlClient();
    if (control === null) return;
    let live = true;
    void control.importer.ledger().then((ledger) => {
      if (live && ledger.ok) setRun([...ledger.value.runs].reverse().find((entry) => entry.made.length > 0) ?? null);
    });
    return () => {
      live = false;
    };
  }, [refreshKey]);
  return run;
}

export function BringInPage() {
  const flow = useBringIn();
  const { state } = flow;
  const [looked, setLooked] = useState(false);
  const lastRun = useLastRun(state.step);
  const keeperName = flow.keeperName;
  // A phone's header has room for the title only: the subtitle would be cut to "Y…".
  const phone = useShell().mode === "phone";
  const working = state.step === "looking" || state.step === "bringing" || state.step === "undoing";

  return (
    <>
      <PageHeader noDetailsToggle subtitle={phone ? undefined : "Your agents become Bots. Nothing in those apps changes."} title="Bring in from Claude Code and Codex" />
      <PageBody narrow>
        <div className="grid gap-5" data-step={state.step} data-testid="bring-in">
          {state.step === "idle" || state.step === "looking" || state.step === "error" ? (
            <div className="grid gap-4">
              <p className="text-[14px] leading-relaxed text-muted-foreground max-md:text-[15px]">
                OpenBots looks in Claude Code and Codex on this computer once, when you tap. You see what it found before anything is made. Credentials are never copied, and nothing gets new access.
              </p>
              {state.step === "error" ? (
                <p className="text-[13px] text-destructive-foreground" data-testid="bring-in-error" role="alert">
                  {state.error}
                </p>
              ) : null}
              {flow.why ? <p className="text-[13px] text-muted-foreground">{flow.why}</p> : null}
              <div className="flex items-center gap-3">
                <Button className={PILL} data-testid="bring-in-look" disabled={!flow.ready || working} onClick={() => void flow.look()}>
                  {state.step === "looking" ? <Spinner className="size-4" /> : null}
                  {state.step === "looking" ? "Looking…" : "Look for them"}
                </Button>
                {lastRun !== null && state.step !== "looking" ? (
                  <span className="text-[13px] text-muted-foreground" data-testid="bring-in-last">
                    Brought in on {day(lastRun.at)} ·{" "}
                    <button className="font-medium text-foreground underline-offset-4 hover:underline" data-testid="bring-in-undo-last" onClick={() => void flow.undo(lastRun)} type="button">
                      Undo
                    </button>
                  </span>
                ) : null}
              </div>
            </div>
          ) : null}

          {state.step === "preview" || state.step === "bringing" ? (
            <>
              <PlanPreview keeperName={keeperName} looked={looked} onLooked={setLooked} plan={state.plan} />
              <div className="flex items-center gap-2">
                <Button
                  className={PILL}
                  data-testid="bring-in-go"
                  disabled={state.plan.empty || state.step === "bringing" || (state.plan.needsLook > 0 && !looked)}
                  onClick={() => void flow.bring(state.plan)}
                >
                  {state.step === "bringing" ? <Spinner className="size-4" /> : null}
                  {state.step === "bringing" ? "Bringing in…" : state.plan.empty ? "Nothing new to bring in" : "Bring in"}
                </Button>
                <Button className={SECONDARY} data-testid="bring-in-cancel" disabled={state.step === "bringing"} onClick={flow.reset} variant="ghost">
                  Cancel
                </Button>
              </div>
            </>
          ) : null}

          {state.step === "done" ? (
            <>
              <OutcomeLines keeperName={keeperName ?? "your first Bot"} outcome={state.outcome} />
              <div className="flex flex-wrap items-center gap-2">
                {flow.keeper !== null ? (
                  <Button className={PILL} data-testid="bring-in-open" render={<Link params={{ slug: flow.keeper.slug }} to="/bots/$slug" />}>
                    Open {keeperName ?? "your Bot"}
                  </Button>
                ) : null}
                {state.run.made.length > 0 ? (
                  <Button className={SECONDARY} data-testid="bring-in-undo" onClick={() => void flow.undo(state.run)} variant="ghost">
                    Undo
                  </Button>
                ) : null}
              </div>
            </>
          ) : null}

          {state.step === "undoing" ? (
            <p className="flex items-center gap-2 text-[14px] text-muted-foreground">
              <Spinner className="size-4" /> Taking it back…
            </p>
          ) : null}

          {state.step === "undone" ? (
            <div className="grid gap-3" data-testid="bring-in-undone">
              <p className="text-[14px] text-foreground">{state.undone.removed === 0 ? "Nothing to take back." : `Took back ${state.undone.removed === 1 ? "1 thing" : `${state.undone.removed} things`}.`}</p>
              {state.undone.kept.map((line) => (
                <p className="text-[13px] text-muted-foreground" key={line}>
                  {line}
                </p>
              ))}
              <div>
                <Button className={SECONDARY} onClick={flow.reset} variant="ghost">
                  Done
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      </PageBody>
    </>
  );
}
