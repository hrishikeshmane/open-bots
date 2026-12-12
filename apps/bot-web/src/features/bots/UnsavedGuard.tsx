/**
 * Bot settings never drops unsaved Profile edits silently (shell design §5, round 2): while the form
 * has changes, leaving it (another page of the modal, the X, Esc, the backdrop, Back, Cancel, a link)
 * asks first, "Discard changes?" with Keep editing and Discard; a reload or a closed tab gets the
 * browser's own question. TanStack's `useBlocker` holds a navigation until the answer; the modal's
 * close guard (app/shell/appModal `setModalCloseGuard`) holds Esc, the X and the backdrop before the
 * modal starts to close. Inside the Bot panel, `ask` holds the panel's own Back, Esc and tab switch.
 */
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
import { useBlocker, useRouter } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";

import { closeAppModal, setModalCloseGuard } from "../../app/shell/appModal";
import { PHONE_TAP } from "../connection/ui";

/** The form's fields and voice as one comparable value: unsaved while it differs from the saved one. */
export const formSnapshot = (value: unknown): string => JSON.stringify(value);

/**
 * The saved form after a move that saved only the model (Move to Bots (Claude): BotState, no
 * bot.json, so nothing reloads the form): the baseline takes the new model, so the move alone is
 * no unsaved edit, and anything else still unsaved still is.
 */
export function baselineAfterMove(baseline: string, model: unknown): string {
  const saved = JSON.parse(baseline) as { draft: Record<string, unknown>; voice: unknown };
  return formSnapshot({ ...saved, draft: { ...saved.draft, model } });
}

export function useUnsavedGuard(dirty: boolean, name: string) {
  const router = useRouter();
  const dirtyNow = useRef(dirty);
  dirtyNow.current = dirty;
  // Discard on a held close: the close goes on unasked.
  const discarding = useRef(false);
  const [closeHeld, setCloseHeld] = useState(false);
  // A leave held inside the Bot panel (its Back, Esc, a tab): Discard goes on with it.
  const held = useRef<(() => void) | null>(null);
  const blocker = useBlocker({ shouldBlockFn: () => dirtyNow.current && !discarding.current, withResolver: true, enableBeforeUnload: () => dirtyNow.current && !discarding.current });
  useEffect(
    () =>
      setModalCloseGuard(() => {
        if (!dirtyNow.current || discarding.current) return true;
        setCloseHeld(true);
        return false;
      }),
    [],
  );
  const asking = blocker.status === "blocked" || closeHeld;
  const keep = () => {
    held.current = null;
    setCloseHeld(false);
    blocker.reset?.();
  };
  const discard = () => {
    if (blocker.status === "blocked") return blocker.proceed();
    discarding.current = true;
    setCloseHeld(false);
    const then = held.current;
    held.current = null;
    if (then !== null) {
      then();
      discarding.current = false;
      return;
    }
    closeAppModal(router);
  };
  /** Whether leaving may go on now; if not, the dialog asks and Discard runs `then`. */
  const ask = useCallback((then: () => void): boolean => {
    if (!dirtyNow.current || discarding.current) return true;
    held.current = then;
    setCloseHeld(true);
    return false;
  }, []);
  const dialog = (
    <AlertDialog onOpenChange={(open) => (open ? undefined : keep())} open={asking}>
      <AlertDialogPopup data-testid="discard-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>Discard changes?</AlertDialogTitle>
          <AlertDialogDescription>Your edits to {name} aren't saved yet.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button className={PHONE_TAP} data-testid="discard-keep" variant="ghost" />}>Keep editing</AlertDialogClose>
          <Button className={PHONE_TAP} data-testid="discard-confirm" onClick={discard} variant="destructive">
            Discard
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
  return { dialog, blocked: asking, ask };
}
