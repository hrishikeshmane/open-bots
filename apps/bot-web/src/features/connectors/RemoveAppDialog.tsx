import type { CatalogApp } from "@open-bots/bot-kit/control";
import { Button } from "@open-bots/bot-ui/components/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPopup, DialogTitle } from "@open-bots/bot-ui/components/dialog";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { toast } from "~/lib/toast";
import { useState } from "react";

import { removeApp } from "../../lib/connectors";
import { popView } from "./dialogStore";
import { resetConnectFlow } from "./useConnectFlow";

/** "Chief of Staff and Scout" (Bot names for ids). */
const botList = (ids: ReadonlyArray<string>, names: ReadonlyMap<string, string>) => {
  const list = ids.map((id) => names.get(id) ?? id);
  return list.length <= 1 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;
};

export function RemoveAppDialog(props: { readonly app: CatalogApp; readonly bots: ReadonlyArray<string>; readonly botNames: ReadonlyMap<string, string>; readonly twins: ReadonlyArray<string>; readonly open: boolean; readonly onOpenChange: (open: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    const result = await removeApp(props.app);
    setBusy(false);
    if (!result.ok) {
      // The runtime's delete failed after the Bots lost it (the launcher fails closed): say who.
      const lost = "lost" in result ? result.lost : undefined;
      const took = lost && lost.bots.length > 0 ? ` ${botList(lost.bots, props.botNames)} lost it already.` : "";
      const none = lost && lost.failed.length > 0 ? ` ${botList(lost.failed, props.botNames)} ${lost.failed.length === 1 ? "has" : "have"} no apps until you give them again.` : "";
      // `accounts_left`: the app is gone but its saved key isn't; the launcher's own plain line says so.
      // Unreachable: our own words say so; anything else is the runtime's, never shown (apps-v2 §4), so a plain retry (qa-4 words).
      const said = result.code === "accounts_left" || result.status === 0 ? result.error : `${props.app.name} wasn't removed. Try again.`;
      return setError(`${said}${took}${none}`);
    }
    resetConnectFlow(props.app);
    props.onOpenChange(false);
    popView();
    // A Bot whose grant couldn't be applied without the app keeps no apps at all until it is (the launcher's fail-closed).
    if (result.value.failed.length > 0) {
      const ids = result.value.failed.map((entry) => entry.botId);
      toast({ type: "error", title: `${props.app.name} is removed. ${botList(ids, props.botNames)} ${ids.length === 1 ? "has" : "have"} no apps until you give them again on ${ids.length === 1 ? "its" : "their"} Apps page.` });
    }
  };
  return (
    <Dialog onOpenChange={props.onOpenChange} open={props.open}>
      <DialogPopup data-testid="remove-app-dialog">
        <DialogHeader>
          <DialogTitle className="text-lg">Remove {props.app.name}?</DialogTitle>
          <DialogDescription>
            {props.bots.length > 0
              ? `${props.bots.join(", ")} ${props.bots.length === 1 ? "loses" : "lose"} it now. Adding it back gives it to no Bot.`
              : "No Bot has it. Adding it back later is one tap."}
            {props.twins.length > 0 ? <span data-testid="remove-app-twins">{` ${props.twins.join(", ")} ${props.twins.length === 1 ? "has" : "have"} the same name (${props.app.slug}), so ${props.twins.length === 1 ? "its" : "their"} Bots lose it too.`}</span> : null}
          </DialogDescription>
        </DialogHeader>
        {error ? (
          <p className="px-6 text-xs text-destructive-foreground" data-testid="remove-app-error" role="alert">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button onClick={() => props.onOpenChange(false)} type="button" variant="ghost">
            Cancel
          </Button>
          <Button className={cn(busy && "opacity-80")} data-testid="confirm-remove-app" disabled={busy} onClick={() => void run()} variant="destructive">
            {busy ? <Spinner className="size-4" /> : null} Remove
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
