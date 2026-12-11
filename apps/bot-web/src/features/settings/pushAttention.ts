/**
 * The nav's status mark (settings-plus §1.1, §1.7): Notifications carries an amber dot and one line
 * while this browser could get pushes but hasn't been allowed to ("Not allowed here"), or blocks
 * them ("Blocked here"). Read live, from `navigator.permissions` and its `change` event, so the mark
 * goes the moment the owner allows notifications in the browser. Nothing else earns a mark today.
 *
 * SP2 replaces the live read with lib/webpush `usePushPermission()` when it lands; the words and the
 * rule stay here.
 */
import { useEffect, useState } from "react";

import { deviceSupport, type DeviceSupport } from "../../lib/webpush";
import type { SettingsSectionId } from "./sections";

/** Pure: the Notifications mark for this browser's push support and its notification permission. */
export function pushStatusLine(support: DeviceSupport, permission: NotificationPermission | "unsupported"): string | null {
  if (support === "denied" || (support === "ok" && permission === "denied")) return "Blocked here";
  if (support === "ok" && permission === "default") return "Not allowed here";
  return null;
}

function read(): string | null {
  if (typeof window === "undefined") return null;
  return pushStatusLine(deviceSupport(), typeof Notification === "undefined" ? "unsupported" : Notification.permission);
}

/** This browser's Notifications mark, kept current while Settings is open. */
export function usePushStatus(): string | null {
  const [line, setLine] = useState(read);
  useEffect(() => {
    let status: PermissionStatus | null = null;
    let gone = false;
    const update = () => setLine(read());
    // Some browsers have no query for notifications: then focus is when it may have changed.
    window.addEventListener("focus", update);
    void navigator.permissions
      ?.query({ name: "notifications" })
      .then((result) => {
        if (gone) return;
        status = result;
        result.addEventListener("change", update);
        update();
      })
      .catch(() => undefined);
    return () => {
      gone = true;
      window.removeEventListener("focus", update);
      status?.removeEventListener("change", update);
    };
  }, []);
  return line;
}

/** Each page's mark, if it has one. */
export function useSettingsStatus(): Partial<Record<SettingsSectionId, string>> {
  const push = usePushStatus();
  return push === null ? {} : { notifications: push };
}
