/**
 * Before the first dictation that sends audio out (or downloads a speech pack), once per device and
 * kind: where the audio goes, in plain words, and Allow or Not now. A dialog on a desktop, a bottom
 * sheet on a phone. On-device dictation never asks; nor does the OpenBots server (your own).
 *
 * "server-setup": the server can dictate once it has downloaded its speech model. The sheet offers
 * the download (with its progress, from serverSpeech), then Start dictating. Not now: until then
 * dictation uses the browser's speech service, where it has one.
 */
import { consentCopy, speechRouteLabel, type ConsentKind } from "@open-bots/bot-kit/voice";
import { Button } from "@open-bots/bot-ui/components/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPopup, DialogTitle } from "@open-bots/bot-ui/components/dialog";
import { Drawer, DrawerContent, DrawerHandle, DrawerPopup, DrawerTitle } from "@open-bots/bot-ui/components/drawer";
import { CloudIcon, LaptopIcon, ServerIcon } from "lucide-react";

import { useActiveEnvironment } from "../../connection/hooks";
import { formatModelSize, useServerSpeech } from "./serverSpeech";
import { dictationSupported } from "./webSpeech";

/** Where the audio goes for a kind: Google's or Apple's servers, or (a speech pack) this device. */
const routeOf = (kind: ConsentKind) => (kind === "cloud-google" ? "google" : kind === "cloud-apple" ? "apple" : "on-device");

/** The body without its closing "Sent to …" (shown on its own line). */
const bodyWithout = (body: string, where: string) => (body.endsWith(` ${where}.`) ? body.slice(0, -(where.length + 2)) : body);

interface SheetCopy {
  readonly title: string;
  readonly body: string;
  readonly where: string;
  readonly allow: string;
  readonly busy: boolean;
}

/** The server's setup: the model to download, its progress, then ready. */
function useSetupCopy(open: boolean): SheetCopy & { readonly progress: number | null; readonly error: string | null; readonly hint: string | null } {
  const environment = useActiveEnvironment();
  const speech = useServerSpeech(environment?.environmentId ?? null);
  const server = environment?.label ?? "your OpenBots server";
  const setup = speech.setup;
  const hint = open && dictationSupported() ? "Not now: until then, dictation uses this browser's speech service." : null;
  if (setup === null) return { title: "Ready to dictate", body: `${server} turns your voice into text from now on.`, where: `On ${server}`, allow: "Start dictating", busy: false, progress: null, error: null, hint: null };
  const { model } = setup;
  const progress = setup.downloading ? (model.downloadedBytes === null ? 0 : Math.round((model.downloadedBytes / Math.max(1, model.sizeBytes)) * 100)) : null;
  return {
    title: "Set up dictation",
    body: `${server} turns your voice into text itself, so your audio stays with it. First it downloads its speech model (${model.name}, ${formatModelSize(model.sizeBytes)}), once.`,
    where: `On ${server}`,
    allow: setup.downloading ? (model.state === "verifying" ? "Checking the download…" : `Downloading ${progress ?? 0}%`) : setup.error ? "Try again" : "Download",
    busy: setup.downloading,
    progress,
    error: setup.error,
    hint,
  };
}

export function ConsentSheet(props: { readonly kind: ConsentKind | "server-setup" | null; readonly phone: boolean; readonly onAllow: () => void; readonly onNotNow: () => void }) {
  const kind = props.kind;
  const open = kind !== null;
  const serverSetup = kind === "server-setup";
  const setupCopy = useSetupCopy(serverSetup);
  const consent = kind && kind !== "server-setup" ? consentCopy(kind) : null;
  const route = kind && kind !== "server-setup" ? routeOf(kind) : null;
  const where = serverSetup ? setupCopy.where : route ? speechRouteLabel(route) : "";
  const copy: SheetCopy | null = serverSetup ? setupCopy : consent ? { title: consent.title, body: bodyWithout(consent.body, where), where, allow: consent.allow, busy: false } : null;
  const WhereIcon = serverSetup ? ServerIcon : route === "on-device" ? LaptopIcon : CloudIcon;
  const whereLine = (
    <>
      <p className="flex items-center gap-2 text-sm font-medium text-foreground" data-testid="voice-consent-where">
        <WhereIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        {where}
      </p>
      {serverSetup && setupCopy.progress !== null ? (
        <div aria-label="Speech model download" aria-valuemax={100} aria-valuemin={0} aria-valuenow={setupCopy.progress} className="h-1 overflow-hidden rounded-full bg-muted" role="progressbar">
          {/* scaleX, not width: the bar's fill moves on the compositor. */}
          <div className="h-full origin-left bg-primary transition-transform duration-(--duration-enter) ease-(--ease-out) motion-reduce:transition-none" style={{ transform: `scaleX(${setupCopy.progress / 100})` }} />
        </div>
      ) : null}
      {serverSetup && setupCopy.error ? (
        <p className="text-sm text-destructive-foreground" role="alert">
          {setupCopy.error}
        </p>
      ) : null}
      {serverSetup && setupCopy.hint ? <p className="text-xs text-muted-foreground">{setupCopy.hint}</p> : null}
    </>
  );
  const body = copy?.body ?? "";
  const allow = (
    <Button className="touch:min-h-11" busy={copy?.busy === true} data-testid="voice-consent-allow" onClick={props.onAllow} type="button">
      {copy?.allow}
    </Button>
  );
  const notNow = (
    <Button className="touch:min-h-11" data-testid="voice-consent-not-now" onClick={props.onNotNow} type="button" variant="ghost">
      Not now
    </Button>
  );

  if (props.phone) {
    return (
      <Drawer onOpenChange={(next) => (next ? undefined : props.onNotNow())} open={open} swipeDirection="down">
        <DrawerPopup className="pb-[calc(env(safe-area-inset-bottom)+12px)]" data-kind={kind ?? undefined} data-testid="voice-consent" side="bottom">
          <DrawerHandle />
          <DrawerContent className="grid gap-3 px-5 pt-3 pb-2">
            <DrawerTitle className="text-17 font-semibold text-strong">{copy?.title}</DrawerTitle>
            <p className="text-15 text-muted-foreground">{body}</p>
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
