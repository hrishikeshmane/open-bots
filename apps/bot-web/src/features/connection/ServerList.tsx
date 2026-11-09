import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "@open-bots/bot-ui/components/alert-dialog";
import { Badge } from "@open-bots/bot-ui/components/badge";
import { Button } from "@open-bots/bot-ui/components/button";
import { resolveVersionSkew } from "@open-bots/t3-adapter";
import { useState } from "react";

import { EXPECTED_T3_VERSION } from "../../app/version";
import { t3 } from "../../connection/client";
import { setLauncherControl } from "../../connection/control";
import { setActiveEnvironment, useActiveEnvironment, useSavedEnvironments, useServerInfo, type SavedEnvironment } from "../../connection/hooks";
import { runCommand } from "../../lib/commands";
import { hostOf, shortHostLabel, useServerHealth } from "./health";
import { launcherCli } from "./ui";
import { HealthDot, PHONE_TAP } from "./ui";

/**
 * "Forget {server}?": this browser drops the server, its credentials and its launcher token (the
 * server list's Forget, and the account menu's Forget this browser).
 */
export function ForgetServerDialog(props: {
  readonly environment: SavedEnvironment;
  readonly active: boolean;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onError: (error: string) => void;
}) {
  const { environment, active } = props;
  return (
    <AlertDialog onOpenChange={props.onOpenChange} open={props.open}>
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>Forget {shortHostLabel(environment.label)}?</AlertDialogTitle>
          <AlertDialogDescription>
            This browser drops the server, its credentials and its launcher token; Bots and chats stay on the server. The server has no way for a
            browser to end its own session, so the session itself stays valid on the server for up to 30 days. If this device is not yours,
            sign it out on the server host: <code className="font-mono text-[0.92em]">{launcherCli().cli} sessions</code> lists the paired browsers, then{" "}
            <code className="font-mono text-[0.92em]">{launcherCli().cli} sessions --revoke &lt;id&gt;</code>.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button className={PHONE_TAP} variant="ghost" />}>Cancel</AlertDialogClose>
          <Button
            onClick={() => {
              props.onOpenChange(false);
              void runCommand(t3.servers.remove, environment.environmentId).then((result) => {
                if (!result.ok) {
                  props.onError(result.error);
                  return;
                }
                // The launcher token belongs to this server: it goes with it.
                setLauncherControl(environment.environmentId, null);
                if (active) setActiveEnvironment(null);
              });
            }}
            className={PHONE_TAP}
            data-testid="forget-confirm"
            variant="destructive"
          >
            Forget server
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}

function ServerRow(props: { readonly environment: SavedEnvironment; readonly active: boolean }) {
  const { environment, active } = props;
  const health = useServerHealth(environment);
  const info = useServerInfo(environment.environmentId);
  const skew = resolveVersionSkew(info?.serverVersion, EXPECTED_T3_VERSION);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const down = health.state === "server-down" || health.state === "blocked";
  return (
    <li
      className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-3 py-2.5 max-md:grid-cols-[auto_minmax(0,1fr)] max-md:py-3"
      data-active={active || undefined}
      data-state={health.state}
      data-testid="saved-server"
    >
      <HealthDot state={health.state} />
      <div className="min-w-0">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="min-w-0 max-w-full truncate text-[13px] font-medium text-strong max-md:text-[15px]" title={environment.label}>
            {shortHostLabel(environment.label)}
          </span>
          {active ? <Badge variant="secondary">Active</Badge> : null}
          {skew ? (
            <Badge data-kind={skew.kind} data-testid="server-skew" title={skew.message} variant="warning">
              {skew.kind === "server-older" ? "Older server" : skew.kind === "server-newer" ? "Newer server" : "Other server"}
            </Badge>
          ) : null}
        </div>
        <div className="truncate font-mono text-[11.5px] text-muted-foreground max-md:text-[12.5px]" title={skew?.message}>
          {hostOf(environment.httpBaseUrl) ?? environment.environmentId}
          {info?.serverVersion ? ` · ${info.serverVersion}` : ""}
          <span className={health.state === "connected" ? "" : down || health.state === "unauthorized" ? "text-destructive-foreground" : ""}>
            {` · ${health.label}`}
          </span>
        </div>
        {health.detail && health.state !== "connected" ? (
          <div className="truncate text-xs text-muted-foreground" title={health.rawDetail ?? undefined}>
            {health.detail}
          </div>
        ) : null}
        {error ? (
          <div className="text-xs text-destructive-foreground" role="alert">
            {error}
          </div>
        ) : null}
      </div>
      <div className="flex items-center gap-1 max-md:col-start-2">
        {down ? (
          <Button onClick={() => void runCommand(t3.servers.retry, environment.environmentId)} className={PHONE_TAP} size="xs" variant="outline">
            Retry
          </Button>
        ) : null}
        {active ? null : (
          <Button onClick={() => setActiveEnvironment(environment.environmentId)} className={PHONE_TAP} size="xs" variant="outline">
            Use
          </Button>
        )}
        <Button className={PHONE_TAP} data-testid="server-forget" onClick={() => setConfirm(true)} size="xs" variant="ghost-destructive">
          Forget
        </Button>
      </div>
      <ForgetServerDialog active={active} environment={environment} onError={setError} onOpenChange={setConfirm} open={confirm} />
    </li>
  );
}

/** Remembered servers: switch the active one, retry a down one, forget one. */
export function ServerList(props: { readonly empty?: React.ReactNode }) {
  const { environments } = useSavedEnvironments();
  const active = useActiveEnvironment();
  if (environments.length === 0) return <>{props.empty ?? null}</>;
  return (
    <ul className="divide-y divide-border-soft overflow-hidden rounded-xl border border-border-soft bg-surface" data-testid="server-list">
      {environments.map((environment) => (
        <ServerRow active={active?.environmentId === environment.environmentId} environment={environment} key={environment.environmentId} />
      ))}
    </ul>
  );
}
