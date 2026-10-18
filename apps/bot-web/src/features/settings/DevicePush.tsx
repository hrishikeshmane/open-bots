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
import { deviceSupport, disableDevicePush, enableDevicePush, removeDevice, testDevicePush, thisDevice, useDeviceEntry, type DeviceSupport } from "../../lib/webpush";
import { PHONE_TAP } from "../connection/ui";
import { Row, SwitchRow } from "./rows";
import { useIsPhoneCredential } from "../../connection/control";

const SUPPORT_TEXT: Readonly<Record<Exclude<DeviceSupport, "ok">, string>> = {
  unsupported: "This browser can't get pushes. Use ntfy below.",
  "ios-install": "On iPhone and iPad, pushes reach an app added to the Home Screen only, and that needs phone access, which comes later. Use ntfy below for now.",
  insecure: "Pushes need a secure address: https, or this computer's own 127.0.0.1.",
  "worker-off": "This launcher serves the app without its offline service worker (started with --no-service-worker), and pushes to this device need it.",
  dev: "A development build: the offline service worker, and with it pushes to this device, runs only in the built app.",
  denied: "Blocked by the browser: allow notifications for this site in its site settings, then turn this on.",
};

export function GroupLabel(props: { readonly children: ReactNode }) {
  return <div className="px-4 pb-1.5 pt-3.5 text-[11px] font-medium uppercase tracking-wide text-faint max-md:text-[12px]">{props.children}</div>;
}

const ago = (iso: string | null, now: number) => {
  if (iso === null) return null;
  const minutes = Math.round((now - Date.parse(iso)) / 60_000);
  if (!Number.isFinite(minutes)) return null;
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours} h ago` : `${Math.round(hours / 24)} d ago`;
};

function deviceLine(device: WebPushSubscriptionView, now: number): string {
  const ok = ago(device.lastOkAt, now);
  if (device.lastError) return `Last push failed: ${device.lastError}`;
  return ok ? `Last push ${ok}` : `Added ${ago(device.createdAt, now) ?? ""}, no push yet`.trim();
}

export function DevicePushRows(props: { readonly info: NotificationsInfo; readonly save: (patch: PushConfigInput) => void }) {
  const worker = useServiceWorkerState();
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
    return <Row description="This launcher is older than pushes to a browser: restart it from a current checkout." testId="device-push-old" title="Push to this device" />;
  }
  const support = worker === "starting" ? "ok" : deviceSupport(worker);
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
      ? SUPPORT_TEXT[support]
      : on
        ? `On: pushes reach this browser even when OpenBots is closed. ${deviceLine(mine, now)}.`
        : "Pushes from your Bots arrive here even when OpenBots is closed, encrypted for this device: the push service can't read them.";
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
        <div className="flex items-center gap-3 px-4 py-3 enter-rise max-md:flex-wrap" data-testid="device-reply-offer">
          <BellRingIcon aria-hidden className="size-4 shrink-0 self-start text-muted-foreground max-md:mt-1" />
          <div className="min-w-0 flex-1 max-md:basis-[calc(100%-2rem)]">
            <p className="text-[13px] font-medium text-strong max-md:text-[15px]">Also when a Bot replies?</p>
            <p className="text-[12px] text-muted-foreground max-md:text-[13.5px]">A push when a Bot finishes replying to you and you haven't seen it. Just the Bot's name, never the reply.</p>
          </div>
          <div className="flex gap-2 max-md:w-full max-md:justify-end">
            <Button
              className={PHONE_TAP}
              data-testid="device-reply-yes"
              onClick={() => {
                props.save({ events: { replyReady: true } });
                setOfferReply(false);
              }}
              size="xs"
            >
              Yes
            </Button>
            <Button className={PHONE_TAP} data-testid="device-reply-no" onClick={() => setOfferReply(false)} size="xs" variant="ghost">
              Not now
            </Button>
          </div>
        </div>
      ) : null}
      {on ? (
        <Row
          control={
            <Button className={PHONE_TAP} data-testid="device-test" disabled={busy === "test"} onClick={() => void test()} size="xs" variant="outline">
              <SendIcon />
              Send a test
            </Button>
          }
          description="One push to this browser only."
          title="Test"
        />
      ) : null}
      {message ? (
        <p className={cn("px-4 py-2.5 text-[12px] max-md:text-[13.5px]", message.tone === "ok" ? "text-success-foreground" : "text-destructive-foreground")} data-testid={message.tone === "ok" ? "device-message" : "device-error"} role={message.tone === "ok" ? "status" : "alert"}>
          {message.text}
        </p>
      ) : null}
      {webPush.subscriptions.length > 0 ? (
        <div className="grid gap-0 px-4 py-2" data-testid="device-list">
          <p className="pb-1 text-[12px] text-muted-foreground max-md:text-[13.5px]">Devices that get pushes. Remove one to stop its pushes at once.</p>
          {webPush.subscriptions.map((device) => (
            <div className="flex min-w-0 items-center gap-3 py-2 max-md:min-h-14" data-id={device.id} data-testid="device-row" key={device.id}>
              <MonitorSmartphoneIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] font-medium text-strong max-md:text-[15px]">
                  <span className="min-w-0 truncate">{device.label}</span>
                  {device.id === mine?.id ? <span className="shrink-0 rounded-full bg-control px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground max-md:text-[12px]">This device</span> : null}
                </p>
                <p className={cn("truncate text-[12px] max-md:text-[13.5px]", device.lastError ? "text-warning-foreground" : "text-muted-foreground")}>
                  {device.endpointHost} · {deviceLine(device, now)}
                </p>
              </div>
              <Button className={PHONE_TAP} data-testid="device-remove" disabled={busy === device.id} onClick={() => void remove(device.id)} size="xs" variant="ghost">
                Remove
              </Button>
            </div>
          ))}
        </div>
      ) : null}
    </>
  );
}
