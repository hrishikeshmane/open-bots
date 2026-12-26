/**
 * The launcher's permission levels (`GET`/`PUT /v1/permissions`, docs/design/permissions-v07.md),
 * read once per tab and shared: Settings › Permissions changes them, and every chat's safety line
 * and the create form say the Bot's level at once.
 *
 *   usePermissions()          { view, error, save }: the view (null until read) and a save that keeps it
 *   useBotPermissionLevel(slug)   the level a Bot runs at, or null while unknown (no launcher, not read)
 */
import type { ControlClient } from "@open-bots/bot-kit/control";
import { levelOf, type PermissionLevel, type PermissionsView } from "@open-bots/bot-kit/permissions";
import { useCallback, useEffect, useSyncExternalStore } from "react";

import { launcherControlClient } from "../connection/control";
import { onLauncherBack } from "../connection/launcherGate";

interface Store {
  readonly view: PermissionsView | null;
  readonly error: string | null;
}

let store: Store = { view: null, error: null };
let reading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function write(next: Store): void {
  store = next;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

function read(control: ControlClient): void {
  if (store.view !== null || reading !== null) return;
  reading = control.permissions.get().then((result) => {
    reading = null;
    write(result.ok ? { view: result.value, error: null } : { view: null, error: result.error });
  });
}

// A read that failed comes back with the launcher.
onLauncherBack(() => {
  const control = listeners.size > 0 && store.error !== null ? launcherControlClient() : null;
  if (control !== null) read(control);
});

type Saving = Promise<{ readonly ok: true; readonly value: PermissionsView } | { readonly ok: false; readonly error: string }>;

export function usePermissions(): { readonly view: PermissionsView | null; readonly error: string | null; readonly save: (change: Saving) => Promise<void> } {
  const current = useSyncExternalStore(subscribe, () => store);
  useEffect(() => {
    const control = launcherControlClient();
    if (control !== null) read(control);
  }, []);
  const save = useCallback(async (change: Saving) => {
    const result = await change;
    write(result.ok ? { view: result.value, error: null } : { ...store, error: result.error });
  }, []);
  return { view: current.view, error: current.error, save };
}

export function useBotPermissionLevel(slug: string | null): PermissionLevel | null {
  const { view } = usePermissions();
  return slug === null || view === null ? null : levelOf(view, slug);
}
