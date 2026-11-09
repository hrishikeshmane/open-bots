/**
 * A Bot whose home thread runs on an instance Bots may not use (the user's own Codex, or any but
 * `claude-bots`, `codex-bots` and, in dev, the fake agent: adapter `botProviderRefusal`): say so above the composer, which stays disabled, and
 * move it, with its routines, to the bots instance in one click (`~/lib/bots` moveBotProvider).
 */
import { Button } from "@open-bots/bot-ui/components/button";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import type { EnvironmentId, ProviderView } from "@open-bots/t3-adapter";
import { ShieldAlertIcon } from "lucide-react";
import { useState } from "react";

import { launcherControlClient } from "../../connection/control";
import { useProvenModels } from "../account/usePlan";
import { botsInstanceModel, moveBotProvider, useBotRecord } from "../../lib/bots";
import { PHONE_TAP } from "../connection/ui";

export function ProviderNotAllowed(props: {
  readonly slug: string;
  readonly environmentId: EnvironmentId;
  readonly instanceId: string;
  readonly providers: ReadonlyArray<ProviderView>;
}) {
  const { record } = useBotRecord(props.slug);
  const proven = useProvenModels(props.environmentId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = props.providers.find((provider) => provider.instanceId === props.instanceId)?.displayName ?? props.instanceId;
  const move = async () => {
    const control = launcherControlClient();
    if (record === null || control === null) {
      setError("Connect this browser again to move it.");
      return;
    }
    setBusy(true);
    setError(null);
    const result = await moveBotProvider({ environmentId: props.environmentId, control, record, model: botsInstanceModel(props.providers, proven) });
    setBusy(false);
    if (!result.ok) setError(result.error);
  };
  return (
    <div
      className="mx-auto flex w-full items-start gap-3 rounded-2xl border border-warning/32 bg-warning-surface px-3.5 py-3 text-[13px] text-warning-foreground shadow-float max-md:flex-col max-md:text-[15px]"
      data-testid="provider-not-allowed"
      role="status"
    >
      <ShieldAlertIcon className="mt-0.5 size-4 shrink-0 text-warning max-md:hidden" />
      <div className="min-w-0 flex-1">
        <p className="font-medium">This Bot's provider isn't allowed</p>
        <p className="text-warning-foreground/80">
          It runs on “{current}”. Bots run only on Bots (Claude) or Bots (Codex), whose apps, files and approvals OpenBots locks down. Moving it also moves
          its routines.
        </p>
        {error ? (
          <p className="mt-1 text-destructive-foreground" role="alert">
            {error}
          </p>
        ) : null}
      </div>
      <Button className={PHONE_TAP} data-testid="provider-move" disabled={busy} onClick={() => void move()} size="sm">
        {busy ? <Spinner className="size-4" /> : null}
        Move to Bots (Claude)
      </Button>
    </div>
  );
}
