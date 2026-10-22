/**
 * Start fresh (research 25 §6.2): the confirm dialog, opened from the ring's popover and the Bot
 * panel's home chat menu. Calm copy: what stays, what's new, nothing deleted. The launcher does the
 * switch (`~/lib/bots` startFresh); then the Bot's chat page shows the new, empty home chat.
 */
import { earlierHomeTitle } from "@open-bots/bot-kit/bots";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "@open-bots/bot-ui/components/alert-dialog";
import { Button } from "@open-bots/bot-ui/components/button";
import { CODEX_BOTS_INSTANCE_ID } from "@open-bots/t3-adapter";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useMemo, useState, type ReactNode } from "react";

import { modelOf, startFresh, useBotRecord } from "../../lib/bots";
import { freshStartCopy } from "./freshStartCopy";
import { toast } from "~/lib/toast";

/** The dialog for Bot `slug` and a way to open it. */
export function useFreshStart(bot: { readonly slug: string | null; readonly name: string }): { readonly open: (() => void) | null; readonly dialog: ReactNode } {
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();
  const slug = bot.slug;
  const { record } = useBotRecord(slug ?? "");
  const onCodex = record !== null && (modelOf(record)?.instanceId === CODEX_BOTS_INSTANCE_ID || record.homeThread?.providerInstanceId === CODEX_BOTS_INSTANCE_ID);
  // The old chat's name, as the launcher will write it (the day, in this browser's zone).
  const earlier = useMemo(() => (shown ? earlierHomeTitle(Date.now(), Intl.DateTimeFormat().resolvedOptions().timeZone) : ""), [shown]);
  const open = useCallback(() => {
    setError(null);
    setShown(true);
  }, []);
  const confirm = async () => {
    if (slug === null) return;
    setBusy(true);
    setError(null);
    const done = await startFresh(slug);
    setBusy(false);
    if (!done.ok) {
      setError(done.error);
      return;
    }
    setShown(false);
    toast({ type: "success", title: "Started fresh", description: `The earlier chat is in Chats as “${done.value.earlierTitle}”.` });
    void navigate({ to: "/bots/$slug", params: { slug } });
  };
  const dialog =
    slug === null ? null : (
      <AlertDialog onOpenChange={(next) => (busy ? undefined : setShown(next))} open={shown}>
        <AlertDialogPopup data-testid="fresh-start-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>Start fresh with {bot.name}?</AlertDialogTitle>
            <AlertDialogDescription data-testid="fresh-start-copy">
              {freshStartCopy({ name: bot.name, earlier, apps: !onCodex })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {error ? (
            <p className="px-6 text-sm text-error-foreground" data-testid="fresh-start-error" role="alert">
              {error}
            </p>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogClose render={<Button className="max-md:h-11" disabled={busy} variant="ghost" />}>Cancel</AlertDialogClose>
            <Button className="max-md:h-11" data-testid="fresh-start-confirm" disabled={busy} onClick={() => void confirm()}>
              {busy ? "Starting fresh…" : "Start fresh"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    );
  return { open: slug === null ? null : open, dialog };
}
