/**
 * The roster's overlay (registry `overlays`, mounted once in the shell): keeps `currentRoster()`
 * fresh for shortcuts and palette commands whatever is on screen, and renders the dialogs those
 * commands open: the shortcut sheet, the Stop all confirmation, the new-section and tag prompt.
 * (Toasts are T3's, mounted in app/App.tsx.) It builds the roster without previews (previews.ts).
 * It also holds the announcer for Bots off screen (RosterAnnouncer).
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
import { SECTION_MAX, TAG_MAX } from "@open-bots/bot-kit/domain";
import { Button } from "@open-bots/bot-ui/components/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "@open-bots/bot-ui/components/dialog";
import { Input } from "@open-bots/bot-ui/components/input";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useEffect, useMemo, useState } from "react";

import { useShell } from "../../app/shell/ShellContext";
import { PHONE_DIALOG, PHONE_INPUT, PHONE_TAP } from "../connection/ui";
import { stopAllRooms } from "../../lib/rooms";
import { moveToSection, setTag, stopBots } from "./actions";
import { RosterAvatar } from "./parts";
import { RosterAnnouncer } from "./RosterAnnouncer";
import { ShortcutSheet } from "./ShortcutSheet";
import { stopAllPrompt, textPrompt, useStopAllPrompt, useTextPrompt } from "./ui";
import { publishRoster, useRoster, useRosterSnapshot } from "./useRoster";

export function RosterOverlay() {
  const roster = useRoster();
  const { mode } = useShell();
  const { view } = roster;
  const navOrder = useMemo(() => (mode === "phone" ? [...view.pinned, ...view.recent] : view.order), [mode, view]);
  useEffect(() => publishRoster({ ...roster, navOrder }), [roster, navOrder]);
  return (
    <>
      <RosterAnnouncer roster={roster} />
      <ShortcutSheet />
      <StopAllDialog />
      <TextPromptDialog />
    </>
  );
}

function StopAllDialog() {
  const slugs = useStopAllPrompt();
  const { view } = useRosterSnapshot();
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState(slugs);
  useEffect(() => {
    if (slugs !== null) setShown(slugs);
  }, [slugs]);
  // Live: a Bot that stopped, or reached an approval, since the dialog opened leaves the list.
  const asked = new Set(slugs ?? shown ?? []);
  const list = view.order.filter((row) => asked.has(row.slug) && row.stoppable);
  const title = list.length === 0 ? "Nothing is running any more" : list.length === 1 ? `Stop ${list[0]!.name}?` : `Stop ${list.length} running Bots?`;
  return (
    <AlertDialog onOpenChange={(open) => (open ? undefined : stopAllPrompt.set(null))} open={slugs !== null}>
      <AlertDialogPopup data-testid="stop-all-confirm">
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>
            Each stops like its chat's Stop button: the Bot stops what it's doing, and anything queued waits until you resume it in that chat. A Bot that is
            waiting on you is never stopped from here. Handoffs pause for all Bots until you turn them back on.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ul className="grid gap-1 px-6 pb-2">
          {list.map((row) => (
            <li className="flex min-w-0 items-center gap-2.5 text-[13.5px]" key={row.slug}>
              <RosterAvatar badge="none" row={row} size={20} />
              <span className="truncate font-medium text-strong" dir="auto">
                {row.name}
              </span>
              <span className="min-w-0 truncate text-muted-foreground" dir="auto">
                {row.statusLine}
              </span>
            </li>
          ))}
        </ul>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button className={PHONE_TAP} variant="ghost" />}>{list.length === 0 ? "Close" : "Keep running"}</AlertDialogClose>
          {list.length > 0 ? (
            <Button
              className={PHONE_TAP}
              data-testid="stop-all-confirm-stop"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                // Decided again at this moment (actions.stopBots), from these names; every room stops too.
                await stopAllRooms();
                await stopBots(list.map((row) => row.slug));
                setBusy(false);
                stopAllPrompt.set(null);
              }}
              variant="destructive"
            >
              {busy ? "Stopping…" : list.length === 1 ? "Stop" : `Stop ${list.length}`}
            </Button>
          ) : null}
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}

/** A Bot's new section, or its tag (the chip by its name; empty removes it). */
function TextPromptDialog() {
  const prompt = useTextPrompt();
  const [shown, setShown] = useState(prompt);
  const [value, setValue] = useState("");
  useEffect(() => {
    if (prompt === null) return;
    setShown(prompt);
    setValue(prompt.initial);
  }, [prompt]);
  const current = prompt ?? shown;
  const tag = current?.kind === "tag";
  const typed = value.trim() !== "";
  // An empty tag removes the one there is; with none, there is nothing to save yet (B16).
  const removes = tag && !typed && (current?.initial.trim() ?? "") !== "";
  const canSave = typed || removes;
  const save = () => {
    if (prompt === null || !canSave) return;
    textPrompt.set(null);
    void (prompt.kind === "tag" ? setTag(prompt.bot, value) : moveToSection(prompt.bot, value));
  };
  const name = current?.bot.name ?? "";
  return (
    <Dialog onOpenChange={(open) => (open ? undefined : textPrompt.set(null))} open={prompt !== null}>
      {/* The popup IS the form: a <form> between it and its header, panel and footer took the
          popup's flex column, so the scrolling panel filled it and pushed the footer out (B5). */}
      <DialogPopup
        className={cn("max-w-sm", PHONE_DIALOG)}
        data-testid={tag ? "tag-dialog" : "section-dialog"}
        render={
          <form
            onSubmit={(event) => {
              event.preventDefault();
              save();
            }}
          />
        }
      >
        <DialogHeader>
          <DialogTitle>{tag ? `Tag ${name}` : `New section for ${name}`}</DialogTitle>
          {tag ? <DialogDescription>A short chip by its name in the roster, like “Kyoto, Nov”. Only this install sees it.</DialogDescription> : null}
        </DialogHeader>
        <DialogPanel>
          <Input
            aria-label={tag ? "Tag" : "Section name"}
            autoFocus
            className={PHONE_INPUT}
            data-testid={tag ? "tag-name" : "section-name"}
            maxLength={tag ? TAG_MAX : SECTION_MAX}
            onChange={(event) => setValue(event.target.value)}
            placeholder={tag ? "SF infra role" : "Daily, Projects, Personal…"}
            value={value}
          />
        </DialogPanel>
        <DialogFooter>
          <Button className={PHONE_TAP} onClick={() => textPrompt.set(null)} type="button" variant="ghost">
            Cancel
          </Button>
          <Button className={PHONE_TAP} data-testid={tag ? "tag-save" : "section-save"} disabled={!canSave} type="submit">
            {tag ? (removes ? "Remove tag" : "Save") : "Move"}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
