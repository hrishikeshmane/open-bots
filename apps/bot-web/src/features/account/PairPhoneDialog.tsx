/**
 * Pair a phone, from the account menu (shell design §6): the one-time code as a QR code and in
 * letters, right here instead of in Settings. A small dialog on a computer, a bottom sheet on a
 * phone. Settings › Computer's pieces, not a fork: the launcher's remote access and phones
 * (`remoteTopic`, `devicesTopic`), its code (`devices.code()`) and DevicesSettings' `AddPhonePanel`.
 *
 * - Remote access on: a code is made as it opens, and a new one a minute before it runs out (the
 *   panel shows the new one). Once a phone pairs with any code made in this opening, "{label} is
 *   connected." and Done.
 * - Remote access off or turning on: one sentence and "Open Settings › Computer". Once it is on, a
 *   code is made.
 * - No launcher controls in this browser: NEEDS_CONTROLS. A failed code: its error and Try again.
 * Closing drops the code: the body mounts per opening, so nothing of it outlives the dialog.
 */
import type { DeviceCode, DeviceView } from "@open-bots/bot-kit/control";
import { Button } from "@open-bots/bot-ui/components/button";
import { Dialog, DialogHeader, DialogPopup, DialogTitle } from "@open-bots/bot-ui/components/dialog";
import { Drawer, DrawerClose, DrawerContent, DrawerHandle, DrawerPopup, DrawerTitle } from "@open-bots/bot-ui/components/drawer";
import { Spinner } from "@open-bots/bot-ui/components/spinner";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useNavigate } from "@tanstack/react-router";
import { XIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { useShell } from "../../app/shell/ShellContext";
import { launcherControlClient, useLauncherControl } from "../../connection/control";
import { useLauncherTopic } from "../../connection/launcherEvents";
import { devicesTopic, remoteTopic } from "../../connection/launcherTopics";
import { AddPhonePanel } from "../settings/DevicesSettings";
import { NEEDS_CONTROLS, NEEDS_UPDATE, PILL } from "../settings/rows";

/** A new code this long before the open one runs out. */
export const RENEW_BEFORE_MS = 60_000;
/** Never sooner than this, so a clock that reads every code as run out doesn't ask in a loop. */
const RENEW_MIN_MS = 15_000;
const NO_PHONES: ReadonlyArray<DeviceView> = [];
const SENTENCE = "max-w-xs text-pretty text-[14px] leading-5 text-muted-foreground";

export function PairPhoneDialog(props: { readonly open: boolean; readonly onOpenChange: (open: boolean) => void }) {
  const phone = useShell().mode === "phone";
  const close = () => props.onOpenChange(false);
  if (phone) {
    return (
      <Drawer onOpenChange={props.onOpenChange} open={props.open} swipeDirection="down">
        <DrawerPopup className="max-h-[92dvh] pb-[calc(var(--safe-bottom,0px)+12px)]" data-testid="pair-phone-dialog" side="bottom">
          <DrawerHandle />
          <div className="flex min-w-0 items-center gap-3 px-5 pt-3 pb-1">
            <DrawerTitle className="min-w-0 flex-1 truncate text-[17px] font-medium text-strong">Pair a phone</DrawerTitle>
            <DrawerClose aria-label="Close" className="press grid size-11 shrink-0 place-items-center rounded-full bg-control text-muted-foreground" data-testid="pair-phone-close">
              <XIcon aria-hidden className="size-5" />
            </DrawerClose>
          </div>
          <DrawerContent className="px-2 pb-2">
            <PairPhoneBody onClose={close} open={props.open} />
          </DrawerContent>
        </DrawerPopup>
      </Drawer>
    );
  }
  return (
    <Dialog onOpenChange={props.onOpenChange} open={props.open}>
      <DialogPopup className="max-w-sm rounded-dialog! border-0! bg-popover! shadow-dialog! backdrop-filter-none!" data-testid="pair-phone-dialog">
        <DialogHeader className="pb-0 max-sm:pb-0">
          <DialogTitle className="text-[18px] leading-6 text-strong">Pair a phone</DialogTitle>
        </DialogHeader>
        <PairPhoneBody onClose={close} open={props.open} />
      </DialogPopup>
    </Dialog>
  );
}

/** One opening's state: the codes made, the one shown, a failure, the phone that paired. */
function PairPhoneBody(props: { readonly open: boolean; readonly onClose: () => void }) {
  const control = useLauncherControl();
  const client = useMemo(() => launcherControlClient(control), [control]);
  const navigate = useNavigate();
  const remoteNow = useLauncherTopic(remoteTopic, true, control);
  const devicesNow = useLauncherTopic(devicesTopic, true, control);
  const remote = remoteNow.status === "ready" || remoteNow.status === "error" ? remoteNow.value : null;
  const remoteError = remoteNow.status === "error" && remote === null ? (remoteNow.httpStatus === 404 ? NEEDS_UPDATE : remoteNow.error) : null;
  const phones = (devicesNow.status === "ready" || devicesNow.status === "error" ? devicesNow.value?.devices : null) ?? NO_PHONES;
  const on = remote?.state === "on";
  const turningOn = remote !== null && !on && (remote.state === "pending" || remote.turnOn?.state === "running");

  const [code, setCode] = useState<DeviceCode | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [paired, setPaired] = useState<string | null>(null);
  // Every code made in this opening: a phone that scanned the one before a renewal still counts.
  const made = useRef(new Set<string>());
  // The latest ask wins; an answer after it, after a pairing or after closing (`alive`) is dropped.
  const asked = useRef(0);
  const inFlight = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const mint = useCallback(async () => {
    if (client === null || inFlight.current) return;
    const mine = ++asked.current;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    const minted = await client.devices.code();
    inFlight.current = false;
    if (!alive.current || mine !== asked.current) return;
    setBusy(false);
    if (minted.ok) {
      if (minted.value.id !== undefined) made.current.add(minted.value.id);
      setCode(minted.value);
    } else {
      setCode(null);
      setError(minted.error);
    }
  }, [client]);

  // A code as soon as remote access is on (at once, or once it has turned on).
  useEffect(() => {
    if (props.open && on && code === null && !busy && error === null && paired === null) void mint();
  }, [props.open, on, code, busy, error, paired, mint]);

  // A new code a minute before this one runs out.
  useEffect(() => {
    if (!props.open || code === null || paired !== null) return;
    const left = Date.parse(code.expiresAt) - Date.now();
    if (!Number.isFinite(left)) return;
    const timer = setTimeout(() => void mint(), Math.max(RENEW_MIN_MS, left > RENEW_BEFORE_MS ? left - RENEW_BEFORE_MS : left));
    return () => clearTimeout(timer);
  }, [props.open, code, paired, mint]);

  // Remote access went off: the code can't reach this computer any more.
  useEffect(() => {
    if (remote !== null && !on && code !== null) setCode(null);
  }, [remote, on, code]);

  // The phone that paired names its code (`codeId`, as Settings › Computer reads it).
  useEffect(() => {
    if (paired !== null || made.current.size === 0) return;
    const added = phones.find((device) => device.codeId != null && made.current.has(device.codeId));
    if (added === undefined) return;
    asked.current += 1;
    setPaired(added.label);
    setCode(null);
    setBusy(false);
  }, [phones, paired, code]);

  if (paired !== null) {
    return (
      <Centered testId="pair-phone-done">
        <p className="text-[15px] leading-6 text-strong" data-testid="pair-phone-connected" role="status">
          {`${paired} is connected.`}
        </p>
        <Button className={PILL} data-testid="pair-phone-finish" onClick={props.onClose} variant="default">
          Done
        </Button>
      </Centered>
    );
  }
  if (control === null) {
    return (
      <Centered testId="pair-phone-no-control">
        <p className={SENTENCE}>{NEEDS_CONTROLS}</p>
      </Centered>
    );
  }
  if (remoteError !== null) {
    return (
      <Centered testId="pair-phone-error">
        <p className={SENTENCE} role="alert">
          {remoteError}
        </p>
      </Centered>
    );
  }
  if (remote === null) return <Waiting text="Checking remote access…" />;
  if (!on) {
    const openSettings = () => {
      props.onClose();
      void navigate({ to: "/settings", hash: "devices" });
    };
    return (
      <Centered testId="pair-phone-remote-off">
        <p className={SENTENCE}>
          {turningOn ? "Remote access is turning on. Then a QR code connects your phone." : "Your phone reaches this computer through remote access, which is off."}
        </p>
        <Button className={cn(PILL, "bg-control")} data-testid="pair-phone-settings" onClick={openSettings} variant="ghost">
          Open Settings › Computer
        </Button>
      </Centered>
    );
  }
  if (code !== null) return <AddPhonePanel code={code} onDone={props.onClose} />;
  if (error !== null) {
    return (
      <Centered testId="pair-phone-failed">
        <p className={SENTENCE} data-testid="pair-phone-failed-error" role="alert">
          {error}
        </p>
        <Button className={cn(PILL, "bg-control")} data-testid="pair-phone-retry" onClick={() => void mint()} variant="ghost">
          Try again
        </Button>
      </Centered>
    );
  }
  return <Waiting text="Making a code…" />;
}

function Centered(props: { readonly testId: string; readonly children: ReactNode }) {
  return (
    <div className="grid min-h-40 place-content-center justify-items-center gap-4 px-6 pt-4 pb-6 text-center enter-fade" data-testid={props.testId}>
      {props.children}
    </div>
  );
}

/** While it asks: the panel's height, so the QR code doesn't push the dialog open. */
function Waiting(props: { readonly text: string }) {
  return (
    <div className="grid min-h-80 place-content-center justify-items-center gap-2 px-6 pb-6 text-center" data-testid="pair-phone-waiting" role="status">
      <Spinner className="size-4 text-muted-foreground" />
      <p className="text-[13px] text-muted-foreground">{props.text}</p>
    </div>
  );
}
