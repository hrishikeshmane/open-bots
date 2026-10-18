/**
 * A Bot's creation intro that a server restart or Stop cut off (RC-17), or that failed: above the
 * composer, say which and offer to start it again (`~/lib/bots` restartIntro). Only while the
 * intro's turn is the chat's last and ended unfinished (bot-kit `introCutOff`, which ChatView
 * checks); a completed intro is never offered again, and writing anything else moves past it.
 * A failed one is never called "cut off" (fresh-install QA FI-12): its error card above says
 * what went wrong (the raw error folded), and for a model this account can't use, the banner
 * says to switch it there first.
 */
import { Button } from "@open-bots/bot-ui/components/button";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import type { EnvironmentId } from "@open-bots/t3-adapter";
import { RotateCcwIcon } from "lucide-react";
import { useState } from "react";

import { launcherControlClient } from "../../connection/control";
import { botSendProblem, restartIntro, type BotRecord } from "../../lib/bots";
import { useHostModels } from "../connection/launcher";

/**
 * Why the intro's turn failed, from its error card (null: a restart or Stop cut it off). `model`:
 * the chat's model now; `stillOn`: it is still the one that wasn't available.
 */
export type IntroFailure = { readonly kind: "model" | "error"; readonly stillOn: boolean; readonly model: string } | null;

export function IntroRestart(props: {
  readonly environmentId: EnvironmentId;
  readonly record: BotRecord;
  readonly attempt: number;
  readonly driver: string | null;
  readonly failure?: IntroFailure;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hostModels = useHostModels();
  const restart = async () => {
    const control = launcherControlClient();
    if (control === null) {
      setError("Pair with this server's launcher to restart it (open a fresh pairing link).");
      return;
    }
    setBusy(true);
    setError(null);
    // Its instance, or a model this host lacks (QA-2 B3 review): nothing is sent then.
    const providerProblem = botSendProblem(props.record, hostModels);
    const result = await restartIntro({ environmentId: props.environmentId, control, record: props.record, driver: props.driver, attempt: props.attempt, providerProblem });
    setBusy(false);
    if (!result.ok) setError(result.error);
  };
  const name = props.record.spec?.name ?? "it";
  const failure = props.failure ?? null;
  const title = failure === null ? "The intro was cut off before it finished" : failure.kind === "model" && failure.stillOn ? "The intro couldn't start: this model isn't available" : "The intro couldn't finish";
  const body =
    failure === null
      ? `Start it again, or just write to ${name} to move on.`
      : failure.kind === "model"
        ? failure.stillOn
          ? `Switch ${name} to another model in the card above, then restart the intro.`
          : `${name} is on ${failure.model} now: restart the intro, or just write to it.`
        : `It stopped on the error above. Restart it, or just write to ${name} to move on.`;
  return (
    <div
      className="mx-auto flex w-full items-center gap-3 rounded-2xl border border-border-soft bg-surface px-3.5 py-2.5 text-[13px] shadow-float max-md:flex-col max-md:items-stretch max-md:text-[15px] in-data-[chat-ready]:enter-rise-lg"
      data-attempt={props.attempt}
      data-failure={failure === null ? "cut-off" : failure.kind}
      data-testid="intro-cut-off"
      role="status"
    >
      <div className="min-w-0 flex-1">
        <p className="font-medium text-strong">{title}</p>
        <p className="text-muted-foreground">{body}</p>
        {error ? (
          <p className="mt-1 text-destructive-foreground" role="alert">
            {error}
          </p>
        ) : null}
      </div>
      <Button className="max-md:h-11" data-testid="intro-restart" disabled={busy} onClick={() => void restart()} size="sm" variant="outline">
        {busy ? <Spinner className="size-4" /> : <RotateCcwIcon />}
        Restart intro
      </Button>
    </div>
  );
}
