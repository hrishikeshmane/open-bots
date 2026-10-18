/** The `?` shortcut sheet: the shell's ShortcutList in a dialog. */
import { Dialog, DialogDescription, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "@open-bots/bot-ui/components/dialog";
import { Kbd } from "@open-bots/bot-ui/components/kbd";

import { ShortcutList } from "../../app/shell/ShortcutList";
import { formatChord } from "../../app/shell/shortcuts";
import { shortcutSheet, useShortcutSheet } from "./ui";

export function ShortcutSheet() {
  const open = useShortcutSheet();
  return (
    <Dialog onOpenChange={shortcutSheet.set} open={open}>
      <DialogPopup className="md:max-w-3xl" data-testid="shortcut-sheet">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>
            Every command is also in the palette ({formatChord("mod+k")}). Plain keys like <Kbd>?</Kbd> work outside text fields.
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <ShortcutList columns />
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
