/**
 * Before the first dictation that sends audio out (or downloads a speech pack), once per device and
 * kind: where the audio goes, in plain words, and Allow or Not now. A dialog on a desktop, a bottom
 * sheet on a phone. On-device dictation never asks.
 */
import { consentCopy, speechRouteLabel, type ConsentKind } from "@open-bots/bot-kit/voice";
import { Button } from "@open-bots/bot-ui/components/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPopup, DialogTitle } from "@open-bots/bot-ui/components/dialog";
import { Drawer, DrawerContent, DrawerHandle, DrawerPopup, DrawerTitle } from "@open-bots/bot-ui/components/drawer";
import { CloudIcon, LaptopIcon } from "lucide-react";

/** Where the audio goes for a kind: Google's or Apple's servers, or (a speech pack) this device. */
const routeOf = (kind: ConsentKind) => (kind === "cloud-google" ? "google" : kind === "cloud-apple" ? "apple" : "on-device");

/** The body without its closing "Sent to …" (shown on its own line). */
const bodyWithout = (body: string, where: string) => (body.endsWith(` ${where}.`) ? body.slice(0, -(where.length + 2)) : body);

export function ConsentSheet(props: { readonly kind: ConsentKind | null; readonly phone: boolean; readonly onAllow: () => void; readonly onNotNow: () => void }) {
  const kind = props.kind;
  const open = kind !== null;
  const copy = kind ? consentCopy(kind) : null;
  const route = kind ? routeOf(kind) : null;
  const where = route ? speechRouteLabel(route) : "";
  const WhereIcon = route === "on-device" ? LaptopIcon : CloudIcon;
  const whereLine = (
    <p className="flex items-center gap-2 text-sm font-medium text-foreground" data-testid="voice-consent-where">
      <WhereIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      {where}
    </p>
  );
  const body = copy ? bodyWithout(copy.body, where) : "";
  const allow = (
    <Button className="max-md:min-h-11" data-testid="voice-consent-allow" onClick={props.onAllow} type="button">
      {copy?.allow}
    </Button>
  );
  const notNow = (
    <Button className="max-md:min-h-11" data-testid="voice-consent-not-now" onClick={props.onNotNow} type="button" variant="ghost">
      Not now
    </Button>
  );

  if (props.phone) {
    return (
      <Drawer onOpenChange={(next) => (next ? undefined : props.onNotNow())} open={open} swipeDirection="down">
        <DrawerPopup className="pb-[calc(env(safe-area-inset-bottom)+12px)]" data-kind={kind ?? undefined} data-testid="voice-consent" side="bottom">
          <DrawerHandle />
          <DrawerContent className="grid gap-3 px-5 pt-3 pb-2">
            <DrawerTitle className="text-[17px] font-semibold text-strong">{copy?.title}</DrawerTitle>
            <p className="text-[15px] text-muted-foreground">{body}</p>
            {whereLine}
            <div className="grid gap-2 pt-2">
              {allow}
              {notNow}
            </div>
          </DrawerContent>
        </DrawerPopup>
      </Drawer>
    );
  }
  return (
    <Dialog onOpenChange={(next) => (next ? undefined : props.onNotNow())} open={open}>
      <DialogPopup className="max-w-md" data-kind={kind ?? undefined} data-testid="voice-consent" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{copy?.title}</DialogTitle>
          <DialogDescription>{body}</DialogDescription>
          {whereLine}
        </DialogHeader>
        <DialogFooter variant="bare">
          {notNow}
          {allow}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
