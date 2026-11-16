/**
 * Apps are on by default (2026-11-09, the owner: "seamless, always yes"). Connect apps always
 * shows the grid; the launcher gets apps ready in the background as it starts (and the first
 * Connect or Add, where it hasn't: `ensureAppsOn`), one quiet line says how far that is
 * (`AppsSetupLine`), apps the owner turned off get one line and Turn on, and a computer that
 * can't run apps gets one plain line and "Use another computer" (`UseAnotherComputerDialog`;
 * running them there is coming soon). Adding apps is the grid's (ConnectAppsPage.tsx). Adding an
 * app gives it to no Bot. No command anywhere.
 */
import { appsElsewhere, appsOffLine, appsPortProblem, appsSetupLine, remoteHostProblem } from "@open-bots/bot-kit/connectors";
import type { ExecutorStatus } from "@open-bots/bot-kit/control";
import { Button } from "@open-bots/bot-ui/components/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPopup, DialogTitle } from "@open-bots/bot-ui/components/dialog";
import { Input } from "@open-bots/bot-ui/components/input";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useId, useState } from "react";

import { connectRemoteComputer, releaseHeldApp, turnOnApps } from "../../lib/connectors";
import { PHONE_INPUT } from "../connection/ui";
import { SmallButton } from "./parts";

/**
 * While apps get ready: "Getting apps ready… 40%". Turned off by the owner: "Apps are off." and
 * Turn on. A computer that can't run them (or whose setup failed): one plain line, "Use another
 * computer" and, after a failed download, Try again. Another program on their port: one line (the
 * launcher's sentence naming it as its tooltip) and Try again. Else nothing.
 */
export function AppsSetupLine(props: { readonly status: ExecutorStatus | null }) {
  const [remote, setRemote] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const setting = appsSetupLine(props.status);
  const off = appsOffLine(props.status);
  const elsewhere = appsElsewhere(props.status);
  const retry = () => {
    setRetrying(true);
    void turnOnApps().finally(() => setRetrying(false));
  };
  if (setting !== null) {
    return (
      <p className="inline-flex items-center gap-2 px-1 text-xs text-muted-foreground" data-progress={props.status?.turnOn?.progress ?? 0} data-testid="apps-setting-up" role="status">
        <Spinner className="size-3.5" /> {setting}
      </p>
    );
  }
  if (off !== null && elsewhere === null) {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-1" data-testid="apps-off">
        <p className="min-w-0 flex-1 text-xs text-muted-foreground max-md:text-[13.5px]">{off}</p>
        <SmallButton className="rounded-full" data-testid="apps-turn-on" disabled={retrying} onClick={retry} variant="secondary">
          {retrying ? <Spinner className="size-3.5" /> : null} Turn on
        </SmallButton>
      </div>
    );
  }
  const port = elsewhere === null ? appsPortProblem(props.status) : null;
  if (port !== null) {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-1" data-testid="apps-port">
        <p className="min-w-0 flex-1 text-xs text-muted-foreground max-md:text-[13.5px]" title={port.detail || undefined}>
          {port.line}
        </p>
        <SmallButton data-testid="apps-retry" disabled={retrying} onClick={retry} variant="ghost">
          {retrying ? <Spinner className="size-3.5" /> : null} Try again
        </SmallButton>
      </div>
    );
  }
  if (elsewhere === null) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-1" data-kind={elsewhere.kind} data-testid="apps-elsewhere">
      <p className="min-w-0 flex-1 text-xs text-muted-foreground max-md:text-[13.5px]" title={elsewhere.detail || undefined}>
        {elsewhere.line}
      </p>
      {elsewhere.retry ? (
        <SmallButton data-testid="apps-retry" disabled={retrying} onClick={retry} variant="ghost">
          {retrying ? <Spinner className="size-3.5" /> : null} Try again
        </SmallButton>
      ) : null}
      <SmallButton className="rounded-full" data-testid="use-another-computer" onClick={() => setRemote(true)} variant="secondary">
        Use another computer
      </SmallButton>
      <UseAnotherComputerDialog onOpenChange={setRemote} open={remote} />
    </div>
  );
}

/** "Use another computer": a host (user@host) and Connect. Running apps there is coming soon; the launcher says so. */
export function UseAnotherComputerDialog(props: { readonly open: boolean; readonly onOpenChange: (open: boolean) => void }) {
  const [host, setHost] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<{ readonly tone: "info" | "error"; readonly text: string } | null>(null);
  const problem = remoteHostProblem(host);
  const close = (open: boolean) => {
    if (busy) return;
    props.onOpenChange(open);
    if (!open) {
      setHost("");
      setTouched(false);
      setAnswer(null);
    }
  };
  const submit = async () => {
    setTouched(true);
    if (problem) return;
    setBusy(true);
    setAnswer(null);
    const result = await connectRemoteComputer(host.trim());
    setBusy(false);
    setAnswer(result.ok ? { tone: "info", text: result.value.message } : { tone: "error", text: result.error });
  };
  const id = useId();
  return (
    <Dialog onOpenChange={close} open={props.open}>
      <DialogPopup className="max-w-md" data-testid="remote-computer-dialog">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <DialogHeader>
            <DialogTitle className="text-lg">Use another computer</DialogTitle>
            <DialogDescription>Apps run on a computer you sign in to with SSH. Sign-ins stay on that computer.</DialogDescription>
          </DialogHeader>
          <div className={cn("grid gap-1.5 px-6", PHONE_INPUT)}>
            <label className="text-[13px] font-medium text-strong max-md:text-[15px]" htmlFor={id}>
              Computer
            </label>
            <Input autoCapitalize="none" autoComplete="off" data-testid="remote-host" id={id} maxLength={300} onChange={(event) => setHost(event.currentTarget.value)} placeholder="me@desktop.local" spellCheck={false} value={host} />
            {touched && problem ? (
              <p className="text-[12px] text-destructive-foreground max-md:text-[13.5px]" data-testid="remote-host-error">
                {problem}
              </p>
            ) : null}
            {answer ? (
              <p className={cn("text-[13px]", answer.tone === "error" ? "text-destructive-foreground" : "text-muted-foreground")} data-testid="remote-result" role={answer.tone === "error" ? "alert" : "status"}>
                {answer.text}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button disabled={busy} onClick={() => close(false)} type="button" variant="ghost">
              {answer?.tone === "info" ? "Done" : "Cancel"}
            </Button>
            <Button data-testid="remote-connect" disabled={busy} type="submit">
              {busy ? <Spinner className="size-4" /> : null} Connect
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

/**
 * Apps held back from every Bot: the runtime made one under a name a Bot's grant uses and OpenBots
 * couldn't remove it. The owner removes it (its detail's Remove), then Check again gives the name back.
 */
export function HeldApps(props: { readonly status: ExecutorStatus }) {
  const held = props.status.heldApps ?? [];
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (held.length === 0) return null;
  const check = async (slug: string) => {
    setBusy(slug);
    setError(null);
    const result = await releaseHeldApp(slug);
    setBusy(null);
    if (!result.ok) setError(result.error);
  };
  return (
    <div className="grid gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-[13px] text-destructive-foreground" data-testid="held-apps" role="alert">
      {held.map((app) => (
        <div className="grid gap-1.5" data-slug={app.slug} data-testid="held-app" key={app.slug}>
          <span>
            <span className="font-semibold">Remove “{app.name}” from your apps.</span> It took the name {app.slug}, which a Bot's grant uses, and OpenBots couldn't remove it. Until you do, no Bot gets {app.slug}.
          </span>
          {app.slug === "*" ? null : (
            <span className="flex flex-wrap items-center gap-2">
              <SmallButton data-testid="held-app-check" disabled={busy !== null} onClick={() => void check(app.slug)} variant="outline">
                {busy === app.slug ? <Spinner className="size-3.5" /> : null} I removed it, check again
              </SmallButton>
            </span>
          )}
        </div>
      ))}
      {error ? <span data-testid="held-app-error">{error}</span> : null}
    </div>
  );
}

