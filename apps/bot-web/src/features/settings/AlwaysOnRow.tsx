/**
 * Settings › Computer › "Keeps running after a restart" (D35: setup no longer installs the
 * always-on service unless asked). Its real state from the launcher (`GET /v1/service`), and the
 * one command that turns it on. Installing is the CLI's: it has to stop and restart the process
 * that serves this page, so there is no button that would cut the page off mid-tap.
 */
import type { ServiceStatus } from "@open-bots/bot-kit/control";
import { ServerIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { launcherControlClient, useLauncherControl } from "../../connection/control";
import { CommandLine } from "../connection/ui";
import { NEEDS_CONTROLS, NEEDS_UPDATE, Row, Section } from "./rows";

const KIND_WORDS: Readonly<Record<NonNullable<ServiceStatus["kind"]>, string>> = {
  "systemd-user": "as a systemd user service",
  launchd: "as a launchd agent",
  cron: "through cron, every 2 minutes",
};

type Read = { readonly kind: "loading" } | { readonly kind: "ready"; readonly status: ServiceStatus } | { readonly kind: "error"; readonly text: string };

export function AlwaysOnSection() {
  const control = useLauncherControl();
  const [read, setRead] = useState<Read>({ kind: "loading" });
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
  const description =
    control === null
      ? NEEDS_CONTROLS
      : read.kind === "loading"
        ? "Checking…"
        : read.kind === "error"
          ? read.text
          : read.status.installed
            ? `On: OpenBots starts again by itself after a restart, ${read.status.kind ? KIND_WORDS[read.status.kind] : "as a service"}.`
            : "Off: OpenBots stops when this computer restarts, and your routines wait. To keep it running, run this once in a terminal on this computer:";
  return (
    <Section id="always-on" title="Always on">
      <Row description={<span data-testid="always-on-status">{description}</span>} icon={ServerIcon} testId="always-on-row" title="Keeps running after a restart">
        {read.kind === "ready" && !read.status.installed ? <CommandLine command={read.status.command} /> : null}
      </Row>
    </Section>
  );
}
