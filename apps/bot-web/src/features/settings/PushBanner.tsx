/**
 * Notifications' banner (settings-plus §1.7): the first thing on the page whenever this browser
 * can't get pushes and the owner can do something about it here. An amber dot, one strong
 * sentence, one muted one, and one action: Allow (the browser's prompt, then this device's
 * subscription), or how to allow when the browser blocks it (no button that can't work), or
 * nothing on an iPhone outside the Home Screen (the steps are the sentence).
 *
 * The permission is read live (lib/webpush `usePushPermission`), so the banner leaves the moment
 * the owner allows notifications in the browser's own settings, with no reload. Leaving: a fade,
 * 4px up, and its height to nothing (`--duration-enter`, `--ease-shift`); a fade only under
 * reduced motion. Everything else (unsupported, insecure, a dev build, the worker off) has no
 * banner: the device row says why, as before.
 */
import { Button } from "@open-bots/bot-ui/components/button";
import { Popover, PopoverPopup, PopoverTrigger } from "@open-bots/bot-ui/components/popover";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useEffect, useRef, useState } from "react";

import { useServiceWorkerState } from "../../lib/pwa";
import { deviceSupport, enableDevicePush, usePushPermission, type DeviceSupport, type PermissionSource, type PushPermission } from "../../lib/webpush";
import { PILL } from "./rows";

export type PushBannerKind = "allow" | "denied" | "ios";

/** Pure: which banner this browser gets, or none. */
export function pushBannerKind(support: DeviceSupport, permission: PushPermission): PushBannerKind | null {
  if (support === "ios-install") return "ios";
  if (support === "denied") return "denied";
  if (support === "ok" && permission === "default") return "allow";
  return null;
}

export const PUSH_BANNER_COPY: Readonly<Record<PushBannerKind, { readonly title: string; readonly line: string }>> = {
  allow: { title: "This browser hasn't been allowed to show notifications.", line: "Pushes go to your other devices until you allow it here." },
  denied: { title: "Notifications are blocked for this site in this browser.", line: "Allow them in the browser's site settings, then come back." },
  ios: { title: "On iPhone, notifications need OpenBots on the Home Screen.", line: "Share › Add to Home Screen, then open it from there." },
};

/** Pure: where this browser keeps a site's notification setting, in one or two short steps. */
export function howToAllow(userAgent: string): { readonly browser: string; readonly steps: ReadonlyArray<string> } {
  const android = /Android/.test(userAgent);
  const ios = /iPhone|iPad|iPod/.test(userAgent);
  if (/Edg\//.test(userAgent)) return { browser: "Edge", steps: ["Click the lock left of the address.", "Set Notifications to Allow."] };
  if (/Firefox\/|FxiOS\//.test(userAgent)) return { browser: "Firefox", steps: ["Click the lock left of the address.", "Next to Send notifications, clear Blocked."] };
  if (/SamsungBrowser\//.test(userAgent)) return { browser: "Samsung Internet", steps: ["Tap ☰ › Settings › Sites and downloads › Notifications.", "Allow this site."] };
  if (/Chrome\/|CriOS\//.test(userAgent)) {
    return android
      ? { browser: "Chrome", steps: ["Tap ⋮ › Settings › Site settings › Notifications.", "Find this site and choose Allow."] }
      : { browser: "Chrome", steps: ["Click the icon left of the address.", "Turn Notifications on."] };
  }
  if (ios) return { browser: "Safari", steps: ["Open the Settings app › Notifications › OpenBots.", "Turn on Allow Notifications."] };
  if (/Safari\//.test(userAgent)) return { browser: "Safari", steps: ["Safari › Settings › Websites › Notifications.", "Find this site and choose Allow."] };
  return { browser: "your browser", steps: ["Open this site's settings (often the icon left of the address).", "Allow notifications."] };
}

const reducedMotion = () =>
  typeof window !== "undefined" && (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true || document.documentElement.dataset.motion === "reduced");

/** The banner, live. `source` lets a test stand in for the browser's permission. */
export function PushBanner(props: { readonly source?: PermissionSource; readonly userAgent?: string }) {
  const permission = usePushPermission(props.source);
  const worker = useServiceWorkerState();
  // While the worker is still starting, assume it will run (DevicePush does the same).
  const live = typeof window === "undefined" ? null : pushBannerKind(worker === "starting" ? deviceSupport("on", permission) : deviceSupport(worker, permission), permission);
  // The banner keeps its last words while it leaves, then is gone.
  const [shown, setShown] = useState<PushBannerKind | null>(live);
  const [leaving, setLeaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const node = useRef<HTMLDivElement | null>(null);
  if (live !== null && (live !== shown || leaving)) {
    setShown(live);
    setLeaving(false);
  } else if (live === null && shown !== null && !leaving) {
    setLeaving(true);
  }
  useEffect(() => {
    if (!leaving) return;
    // The transition's end removes it; a timer covers a tab that never paints it (hidden, no motion).
    const timer = setTimeout(() => {
      setShown(null);
      setLeaving(false);
    }, 400);
    return () => clearTimeout(timer);
  }, [leaving]);
  if (shown === null) return null;
  const copy = PUSH_BANNER_COPY[shown];
  const reduced = reducedMotion();
  const allow = async () => {
    setBusy(true);
    setError(null);
    const result = await enableDevicePush();
    setBusy(false);
    if (!result.ok) setError(result.error);
  };
  const how = howToAllow(props.userAgent ?? (typeof navigator === "undefined" ? "" : navigator.userAgent));
  return (
    <div
      aria-hidden={leaving || undefined}
      className={cn(
        "grid grid-rows-[1fr] transition-[grid-template-rows,opacity,translate,margin-bottom] duration-(--duration-enter) ease-(--ease-shift) motion-reduce:transition-opacity",
        leaving && (reduced ? "opacity-0" : "-mb-6 -translate-y-1 grid-rows-[0fr] opacity-0"),
      )}
      data-kind={shown}
      data-leaving={leaving || undefined}
      data-testid="push-banner"
      onTransitionEnd={(event) => {
        if (event.target === node.current && event.propertyName === "opacity" && leaving) {
          setShown(null);
          setLeaving(false);
        }
      }}
      ref={node}
    >
      <div className="min-h-0 overflow-hidden">
        <div className="flex items-center gap-3 rounded-group bg-warning-surface px-3.5 py-3 max-md:items-start">
          <span aria-hidden className="size-2 shrink-0 rounded-full bg-warning max-md:mt-1.5" />
          <div className="min-w-0 flex-1" role="status">
            <p className="text-[14px] font-semibold text-strong" dir="auto">
              {copy.title}
            </p>
            <p className={cn("text-[13px]", error ? "text-error-foreground" : "text-muted-foreground")} data-testid={error ? "push-banner-error" : undefined} dir="auto">
              {error ?? copy.line}
            </p>
          </div>
          {shown === "allow" ? (
            <Button className={PILL} data-testid="push-banner-allow" disabled={busy || leaving} onClick={() => void allow()} size="xs">
              {busy ? "Allowing…" : "Allow"}
            </Button>
          ) : shown === "denied" ? (
            <Popover>
              <PopoverTrigger
                className="shrink-0 rounded-sm text-[13px] font-medium text-strong underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-11"
                data-testid="push-banner-how"
              >
                How to allow
              </PopoverTrigger>
              <PopoverPopup align="end" className="max-w-72" data-testid="push-banner-how-popup">
                <p className="pb-1.5 text-[13px] font-medium text-strong">In {how.browser}</p>
                <ol className="grid list-decimal gap-1 ps-4 text-[13px] text-muted-foreground">
                  {how.steps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
                <p className="pt-2 text-xs text-faint">This page notices the change by itself.</p>
              </PopoverPopup>
            </Popover>
          ) : null}
        </div>
      </div>
    </div>
  );
}
