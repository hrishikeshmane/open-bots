/**
 * The nav's status mark (settings-plus §1.1, §1.7): Notifications carries an amber dot and one line
 * while this browser could get pushes but hasn't been allowed to ("Not allowed here"), or blocks
 * them ("Blocked here"). Read live, from `navigator.permissions` and its `change` event, so the mark
 * goes the moment the owner allows notifications in the browser. Nothing else earns a mark today.
 * The live read is lib/webpush `usePushPermission()` (the Notifications banner reads the same one).
 */
import { useServiceWorkerState } from "../../lib/pwa";
import { deviceSupport, usePushPermission, type DeviceSupport, type PermissionSource } from "../../lib/webpush";
import type { SettingsSectionId } from "./sections";

/** Pure: the Notifications mark for this browser's push support and its notification permission. */
export function pushStatusLine(support: DeviceSupport, permission: NotificationPermission | "unsupported"): string | null {
  if (support === "denied" || (support === "ok" && permission === "denied")) return "Blocked here";
  if (support === "ok" && permission === "default") return "Not allowed here";
  return null;
}

/** This browser's Notifications mark, kept current while Settings is open. */
export function usePushStatus(source?: PermissionSource): string | null {
  const permission = usePushPermission(source);
  const worker = useServiceWorkerState();
  if (typeof window === "undefined") return null;
  return pushStatusLine(deviceSupport(worker, permission), permission);
}

/** Each page's mark, if it has one. */
export function useSettingsStatus(): Partial<Record<SettingsSectionId, string>> {
  const push = usePushStatus();
  return push === null ? {} : { notifications: push };
}
