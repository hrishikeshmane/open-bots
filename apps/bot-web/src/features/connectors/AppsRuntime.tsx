/**
 * Settings › Advanced: the two places the apps runtime's own details live (apps-v2 §0.3), so no
 * other screen needs them.
 *
 *   AppsRuntimePanel  "Apps runtime": where it runs (address), its version, whether it answers and
 *                     its live feed is up, its log, and the raw text of the last refusals (Copy details)
 *   SignInKeysPanel   the one-time sign-in keys (Google, Microsoft): which is saved, Replace, Remove
 */
import { SIGN_IN_KEY_COPY } from "@open-bots/bot-kit/connectors";
import { Button } from "@open-bots/bot-ui/components/button";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { useState } from "react";

import { removeSignInKey, useExecutor, useRawErrors, useSignInKeys } from "../../lib/connectors";
import { PHONE_TAP } from "../connection/ui";
import { openConnectApps } from "./dialogStore";

const Row = (props: { readonly label: string; readonly value: string | null | undefined; readonly mono?: boolean }) => (
  <div className="grid grid-cols-[8rem_minmax(0,1fr)] gap-3 py-1 text-xs">
    <span className="text-muted-foreground">{props.label}</span>
    <span className={props.mono ? "truncate font-mono text-foreground" : "truncate text-foreground"} title={props.value ?? undefined}>
      {props.value ?? "—"}
    </span>
  </div>
);

export function AppsRuntimePanel() {
  const executor = useExecutor();
  const raw = useRawErrors();
  const [copied, setCopied] = useState(false);
  const status = "value" in executor ? executor.value : null;
  if (status === null) return <p className="text-xs text-muted-foreground">{executor.status === "no-control" ? "Open OpenBots from your computer to see this." : "Checking…"}</p>;
  const details = [
    `mode: ${status.mode ?? "not set up"}${status.compat ? ` (OpenBots' own system libraries; glibc ${status.compat.glibc})` : ""}`,
    `address: ${status.url ?? "—"}`,
    `version: ${status.version ?? "—"}`,
    `answering: ${status.reachable ? "yes" : `no${status.error ? ` (${status.error})` : ""}`}`,
    ...(status.sidecar ? [`log: ${status.sidecar.log}`, `restarts: ${status.sidecar.restarts}`] : []),
    ...(status.turnOn?.error ? [`last setup: ${status.turnOn.state}: ${status.turnOn.error}`] : []),
    ...status.problems.map((problem) => `problem: ${problem}`),
    ...status.findings.map((finding) => `${finding.level}: ${finding.message}`),
    ...raw.map((entry) => `${entry.at} ${entry.what}: ${entry.code ?? "error"}: ${entry.raw}`),
  ].join("\n");
  return (
    <div className="grid gap-2" data-testid="apps-runtime">
      <div className="grid">
        <Row label="Runs" value={status.mode === "managed" ? (status.compat ? "On this computer, with OpenBots' own system libraries" : "On this computer") : status.mode === "external" ? "Your own server" : status.mode === "fake" ? "Stand-in (dev)" : "Not set up"} />
        <Row label="Address" mono value={status.url} />
        <Row label="Version" mono value={status.version} />
        <Row label="Answering" value={status.reachable ? "Yes" : status.configured ? "No" : "—"} />
        {status.sidecar ? <Row label="Log" mono value={status.sidecar.log} /> : null}
      </div>
      {raw.length > 0 ? (
        <div className="grid gap-1" data-testid="apps-runtime-errors">
          <p className="text-xs font-medium text-foreground">Last errors</p>
          <ul className="grid gap-1">
            {raw.slice(0, 5).map((entry) => (
              <li className="font-mono text-[11px] break-words text-muted-foreground" key={`${entry.at}${entry.raw}`}>
                {entry.what}: {entry.code ?? "error"}: {entry.raw}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div>
        <Button
          className={PHONE_TAP}
          data-testid="apps-runtime-copy"
          onClick={() => {
            void navigator.clipboard.writeText(details).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            });
          }}
          size="xs"
          variant="outline"
        >
          {copied ? "Copied" : "Copy details"}
        </Button>
      </div>
    </div>
  );
}

export function SignInKeysPanel() {
  const keys = useSignInKeys();
  const [busy, setBusy] = useState<string | null>(null);
  const list = "value" in keys ? (keys.value?.keys ?? []) : [];
  return (
    <div className="grid gap-2" data-testid="sign-in-keys">
      {(["google", "microsoft"] as const).map((family) => {
        const stored = list.find((key) => key.family === family) ?? null;
        return (
          <div className="flex flex-wrap items-center gap-2 py-1" data-family={family} data-testid="sign-in-key-row" key={family}>
            <span className="min-w-0 flex-1">
              <span className="block text-sm text-foreground">{SIGN_IN_KEY_COPY[family].name}</span>
              <span className="block truncate text-xs text-muted-foreground">{stored ? `Saved · ${stored.clientId.slice(0, 18)}…` : "Not set up. Connect a Google or Microsoft app and it walks you through it."}</span>
            </span>
            <Button className={PHONE_TAP} data-testid="sign-in-key-replace" onClick={() => openConnectApps({ kind: "sign-in-key", family, appId: null })} size="xs" variant="outline">
              {stored ? "Replace" : "Set up"}
            </Button>
            {stored ? (
              <Button
                className={PHONE_TAP}
                data-testid="sign-in-key-remove"
                disabled={busy !== null}
                onClick={() => {
                  setBusy(family);
                  void removeSignInKey(family).finally(() => setBusy(null));
                }}
                size="xs"
                variant="ghost-destructive"
              >
                {busy === family ? <Spinner className="size-3.5" /> : null} Remove
              </Button>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
