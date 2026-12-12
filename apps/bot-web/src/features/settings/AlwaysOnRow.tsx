/**
 * Settings › Computer › "Keeps running after a restart" (D64: on by default after setup): a switch
 * on the launcher's `/v1/service`, which reads the computer's service manager. Neither way stops
 * OpenBots: on starts the service beside it, off keeps it running until the next restart. The
 * switch shows what the launcher read back after the change; what is left (an administrator's
 * lingering, a key the service won't keep) and a failure are lines with a command to copy, never a
 * question here. A launcher from before the switch keeps its command.
 */
import type { ServiceStatus } from "@open-bots/bot-kit/control";
import { Switch } from "@open-bots/bot-ui/components/switch";
import { ServerIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { launcherControlClient, useLauncherControl } from "../../connection/control";
import { CommandLine, PHONE_HIT } from "../connection/ui";
import { NEEDS_CONTROLS, NEEDS_UPDATE, Row, Section } from "./rows";

type Read = { readonly kind: "loading" } | { readonly kind: "ready"; readonly status: ServiceStatus } | { readonly kind: "error"; readonly text: string };

/** The row's one line for a status the launcher read. */
export function alwaysOnLine(status: ServiceStatus): string {
  if (status.dev) return "A dev stack doesn't keep itself running after a restart (npm run dev starts it).";
  // The launcher's own sentence: why it can't be on from here, and what to do (serviceCli.mjs serviceNodeProblem).
  if (!status.available && !status.on && status.reason) return `Off: ${status.reason.replace(/\.$/u, "")}.`;
  if (!status.available && !status.on) return "This computer has no service manager OpenBots can use, so OpenBots runs until it restarts.";
  if (status.on) {
    if (status.kind === "launchd") return "On: OpenBots starts again by itself when you log in to this Mac.";
    return status.notes.some((note) => note.id === "linger") ? "On: after a restart, OpenBots starts again by itself once you log in." : "On: OpenBots starts again by itself after this computer restarts.";
  }
  if (!status.switchable) return "Off: OpenBots stops when this computer restarts, and your routines wait. To keep it running, run this once in a terminal on this computer:";
  return "Off: OpenBots stops when this computer restarts, and your routines wait until you start it.";
}

export function AlwaysOnSection() {
  const control = useLauncherControl();
  const [read, setRead] = useState<Read>({ kind: "loading" });
  // The state a tap asked for, until the launcher answers with what is true.
  const [pending, setPending] = useState<boolean | null>(null);
  useEffect(() => {
    const client = launcherControlClient(control);
    if (client === null) return;
    let gone = false;
    void client.service.get().then((result) => {
      if (gone) return;
      setRead(result.ok ? { kind: "ready", status: result.value } : { kind: "error", text: result.status === 404 ? NEEDS_UPDATE : result.error });
    });
    return () => {
      gone = true;
    };
  }, [control]);
  const turn = (on: boolean) => {
    const client = launcherControlClient(control);
    if (client === null || pending !== null) return;
    setPending(on);
    void client.service.set(on).then((result) => {
      setPending(null);
      if (result.ok) setRead({ kind: "ready", status: result.value });
      // The route said no (a refusal, or the launcher went away): what it said, the switch as it was.
      else if (read.kind === "ready") setRead({ kind: "ready", status: { ...read.status, failure: { message: result.error, command: null } } });
      else setRead({ kind: "error", text: result.error });
    });
  };
  const status = read.kind === "ready" ? read.status : null;
  const description =
    control === null
      ? NEEDS_CONTROLS
      : read.kind === "loading"
        ? "Checking…"
        : read.kind === "error"
          ? read.text
          : pending !== null
            ? pending
              ? "Turning it on…"
              : "Turning it off…"
            : alwaysOnLine(read.status);
  const lines = status === null || pending !== null ? [] : [...(status.failure ? [{ id: "failure", text: failureText(status.failure.message, status.on), command: status.failure.command }] : []), ...status.notes];
  return (
    <Section id="always-on" title="Always on">
      <Row
        control={
          status?.switchable ? (
            <Switch
              aria-label="Keeps running after a restart"
              checked={pending ?? status.on}
              className={PHONE_HIT}
              data-testid="always-on-switch"
              disabled={pending !== null || !status.switchable}
              onCheckedChange={turn}
            />
          ) : null
        }
        description={<span data-testid="always-on-status">{description}</span>}
        icon={ServerIcon}
        inline
        testId="always-on-row"
        title="Keeps running after a restart"
      >
        {status !== null && pending === null && !status.switchable && !status.on && !status.dev && status.available ? <CommandLine command={status.command} /> : null}
        {lines.length > 0 ? (
          <div className="grid gap-2 enter-fade" data-testid="always-on-notes">
            {lines.map((line) => (
              <div className="grid gap-1.5" data-note={line.id} key={line.id}>
                <p className="text-[13px] text-muted-foreground [overflow-wrap:anywhere]" role={line.id === "failure" ? "alert" : undefined}>
                  {line.text}
                </p>
                {line.command ? <CommandLine command={line.command} /> : null}
              </div>
            ))}
          </div>
        ) : null}
      </Row>
    </Section>
  );
}

/** A failed change, in a sentence: what didn't happen, why, and that the command below does it by hand. */
function failureText(message: string, on: boolean): string {
  return `It couldn't be turned ${on ? "off" : "on"}: ${message.replace(/\.$/u, "")}. ${on ? "It is still on." : "It is still off."} To do it by hand, run this in a terminal:`;
}
