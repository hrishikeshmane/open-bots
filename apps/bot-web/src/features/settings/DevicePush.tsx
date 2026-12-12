/**
 * Settings › This device (where "In this browser" was): Web Push to this browser (`~/lib/webpush`; the launcher
 * sends, encrypted for this device), the opt-in "reply ready" offered right after turning it on
 * (Fable r1 phasing: off by default), a test push, and every subscribed device with Remove (revoke
 * its pushes). docs/hld/phone-loop.md §5.5, §6.5.
 */
import type { NotificationsInfo, PushConfigInput, WebPushSubscriptionView } from "@open-bots/bot-kit/notify";
import { Button } from "@open-bots/bot-ui/components/button";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { BellRingIcon, MonitorSmartphoneIcon, SendIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

import { useServiceWorkerState } from "../../lib/pwa";
import { devBotProvider } from "../../lib/bots/lifecycle";
import { deviceSupport, disableDevicePush, enableDevicePush, removeDevice, testDevicePush, thisDevice, useDeviceEntry, usePushPermission, type BotPushRow, type DeviceSupport } from "../../lib/webpush";
import { NEEDS_UPDATE, PILL, Row, SECONDARY, SwitchRow } from "./rows";
import { useIsPhoneCredential } from "../../connection/control";

/** The launcher's own flag, named only where a developer reads it (a dev launcher or build: `devBotProvider`). */
const WORKER_OFF_DEV = "Off on a development stack: pushes to this device need the app's offline copy, which it leaves out.";

const SUPPORT_TEXT: Readonly<Record<Exclude<DeviceSupport, "ok">, string>> = {
  unsupported: "This browser can't get pushes. Use ntfy below.",
  "ios-install": "On iPhone and iPad, pushes reach OpenBots only from the Home Screen: in Safari, tap Share, then Add to Home Screen, and open OpenBots from there. Or use ntfy below.",
  insecure: "Pushes need a secure address: https, or this computer's own 127.0.0.1.",
  "worker-off": "OpenBots on your computer was started without the app's offline copy, and pushes to this device need it. Restart OpenBots the usual way to bring it back, or use ntfy below.",
  dev: "A development build: the offline service worker, and with it pushes to this device, runs only in the built app.",
  denied: "Blocked by the browser: allow notifications for this site in its site settings, then turn this on.",
};

/**
 * A Bot's Notifications row when this browser can't set its pushes up there (lib/webpush
 * `botPushRow`): why, in a line, and the Settings row that can (`settingsLink`).
 */
export const BOT_PUSH_SET_UP: Readonly<Record<Extract<BotPushRow, { kind: "set-up-elsewhere" }>["why"], { readonly text: string; readonly row: string }>> = {
  unsupported: { text: "This browser can't get pushes. Push through ntfy instead.", row: "push-ntfy" },
  "ios-install": { text: "On iPhone and iPad, add OpenBots to the Home Screen first, then turn this on there.", row: "this-device" },
  insecure: { text: "Pushes need a secure address here. Push through ntfy instead.", row: "push-ntfy" },
  "worker-off": { text: "This copy of the app can't get pushes. Push through ntfy instead.", row: "push-ntfy" },
  dev: { text: "A development build can't get pushes. Push through ntfy instead.", row: "push-ntfy" },
  denied: { text: "The browser blocks notifications for this site: allow them in its site settings.", row: "this-device" },
  "old-launcher": { text: "This version of OpenBots pushes only through ntfy.", row: "push-ntfy" },
  unread: { text: "Couldn't read your push settings.", row: "push" },
};

export function GroupLabel(props: { readonly children: ReactNode }) {
  return <div className="px-3 pb-1.5 pt-3.5 text-xs text-muted-foreground sm:px-4">{props.children}</div>;
}

const ago = (iso: string | null, now: number) => {
  if (iso === null) return null;
  const minutes = Math.round((now - Date.parse(iso)) / 60_000);
  if (!Number.isFinite(minutes)) return null;
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours} hr ago` : `${Math.round(hours / 24)} ${Math.round(hours / 24) === 1 ? "day" : "days"} ago`;
};

function deviceLine(device: WebPushSubscriptionView, now: number): string {
  const ok = ago(device.lastOkAt, now);
  if (device.lastError) return `Last push failed: ${device.lastError}`;
  return ok ? `Last push ${ok}` : `Added ${ago(device.createdAt, now) ?? ""}, no push yet`.trim();
}

export function DevicePushRows(props: { readonly info: NotificationsInfo; readonly save: (patch: PushConfigInput) => void }) {
  const worker = useServiceWorkerState();
  // Live, so allowing or blocking in the browser's settings shows here at once (as in the banner).
  const permission = usePushPermission();
  const phone = useIsPhoneCredential();
  useDeviceEntry();
  const [busy, setBusy] = useState<"toggle" | "test" | string | null>(null);
  const [message, setMessage] = useState<{ readonly text: string; readonly tone: "ok" | "warn" } | null>(null);
  const [offerReply, setOfferReply] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const webPush = props.info.webPush;
  if (webPush === undefined) {
    return <Row description={NEEDS_UPDATE} testId="device-push-old" title="Push to this device" />;
  }
  const support = worker === "starting" ? "ok" : deviceSupport(worker, permission);
  const mine = thisDevice(props.info);
  const on = mine !== null;
  const replyReady = props.info.config.events.replyReady === true;

  const toggle = async (checked: boolean) => {
    setBusy("toggle");
    setMessage(null);
    const result = checked ? await enableDevicePush() : await disableDevicePush();
    setBusy(null);
    if (!result.ok) return setMessage({ text: result.error, tone: "warn" });
    // A phone can't turn an event on (quieter only): "Also when a Bot replies?" is the computer's.
    if (checked && !replyReady && !phone) setOfferReply(true);
    if (!checked) setOfferReply(false);
  };
  const test = async () => {
    if (mine === null) return;
    setBusy("test");
    const result = await testDevicePush(mine.id);
    setBusy(null);
    setMessage(result.ok ? { text: "Sent. It should arrive in a few seconds.", tone: "ok" } : { text: result.error, tone: "warn" });
  };
  const remove = async (id: string) => {
    setBusy(id);
    const result = await removeDevice(id);
    setBusy(null);
    if (!result.ok) setMessage({ text: result.error, tone: "warn" });
  };

  const description =
    support !== "ok"
      ? support === "worker-off" && devBotProvider()
        ? WORKER_OFF_DEV
        : SUPPORT_TEXT[support]
      : on
        ? `On, even while OpenBots is closed. ${deviceLine(mine, now)}.`
        : "Encrypted for this browser; arrives even while OpenBots is closed.";
  return (
    <>
      <SwitchRow
        checked={on}
        description={description}
        disabled={busy === "toggle" || (support !== "ok" && !on)}
        onCheckedChange={(checked) => void toggle(checked)}
        testId="device-push"
        title="Push to this device"
      />
      {offerReply ? (
        <div className="flex items-center gap-3 px-3 py-3 enter-rise max-md:flex-wrap sm:px-4" data-testid="device-reply-offer">
          <BellRingIcon aria-hidden className="size-4 shrink-0 self-start text-muted-foreground max-md:mt-1" />
          <div className="min-w-0 flex-1 max-md:basis-[calc(100%-2rem)]">
            <p className="text-sm font-medium text-foreground">Also when a Bot replies?</p>
            <p className="text-xs text-muted-foreground/80">Just the Bot's name, never the reply.</p>
          </div>
          <div className="flex gap-2 max-md:w-full max-md:justify-end">
            <Button
              className={PILL}
              data-testid="device-reply-yes"
              onClick={() => {
                props.save({ events: { replyReady: true } });
                setOfferReply(false);
              }}
              size="xs"
            >
              Yes
            </Button>
            <Button className={SECONDARY} data-testid="device-reply-no" onClick={() => setOfferReply(false)} size="xs" variant="ghost">
              Not now
            </Button>
          </div>
        </div>
      ) : null}
      {on ? (
        <Row
          control={
            <Button className={SECONDARY} data-testid="device-test" disabled={busy === "test"} onClick={() => void test()} size="xs" variant="ghost">
              <SendIcon />
              Send a test
            </Button>
          }
          description="One push to this browser only."
          title="Test"
        />
      ) : null}
      {message ? (
        <p className={cn("px-3 py-2.5 text-xs sm:px-4", message.tone === "ok" ? "text-success-foreground" : "text-destructive-foreground")} data-testid={message.tone === "ok" ? "device-message" : "device-error"} role={message.tone === "ok" ? "status" : "alert"}>
          {message.text}
        </p>
      ) : null}
      {webPush.subscriptions.length > 0 ? (
        <div className="grid gap-0 px-3 py-2 sm:px-4" data-testid="device-list">
          <p className="pb-1 text-xs text-muted-foreground/80">Devices that get pushes. Remove one to stop its pushes at once.</p>
          {webPush.subscriptions.map((device) => (
            <div className="flex min-w-0 items-center gap-3 py-2 max-md:min-h-14" data-id={device.id} data-testid="device-row" key={device.id}>
              <MonitorSmartphoneIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm font-medium text-foreground">
                  <span className="min-w-0 truncate">{device.label}</span>
                  {device.id === mine?.id ? <span className="shrink-0 rounded-full bg-control px-1.5 py-0.5 text-2xs font-medium text-muted-foreground">This device</span> : null}
                </p>
                <p className={cn("truncate text-xs", device.lastError ? "text-warning-foreground" : "text-muted-foreground")}>
                  {device.endpointHost} · {deviceLine(device, now)}
                </p>
              </div>
              <Button className={SECONDARY} data-testid="device-remove" disabled={busy === device.id} onClick={() => void remove(device.id)} size="xs" variant="ghost">
                Remove
              </Button>
            </div>
          ))}
        </div>
      ) : null}
    </>
  );
}
